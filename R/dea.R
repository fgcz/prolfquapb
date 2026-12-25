#' Fit and save one differential expression analysis in an APB result
#'
#' Fits on the included runs. Peptide measurements are normalized before
#' median polish or a nested fit. Without a peptide level, precursors
#' are summed after filtering available q-values at 0.01. Intensities below
#' four are removed. A complete paired design adds a subject term.
#' Contrasts use `G_` followed by the group, as in [read_apb_annotation()].
#' Each analysis keeps its annotation, settings and prolfqua record under
#' `prolfquapb/<name>` in the result. Serialize analyses on the same result.
#'
#' @param path APB Parquet directory. New layers and feature tables are added in place.
#' @param name Unique analysis name, used as a prefix for the new tables.
#' @param annotation Data frame or annotation file for [read_apb_annotation()].
#' @param level Report contrasts at `"protein"` or `"peptide"` level.
#' @param values Start with `"peptide"` intensities or the software's `"protein"` intensities.
#' @param normalization Method for [prolfqua::transform_lfqdata()].
#' @param method Method name or named list for [prolfqua::build_contrast_analysis()].
#'   Nested methods require peptide input and protein output.
#' @return A data frame of contrasts in APB feature order.
#' @export
run_dea <- function(
  path,
  name,
  annotation,
  level = "protein",
  values = "peptide",
  normalization = "vsn",
  method = "lm_impute"
) {
  folder <- .dea_folder(path, name)
  if (dir.exists(folder)) {
    stop("Analysis already exists: ", name)
  }
  key <- if (is.list(method)) method$name else method
  facade <- prolfqua::lookup_facade(key)
  if (is.null(facade)) {
    stop("Unknown method: ", key)
  }
  nested <- facade$needs == "nested"
  .check_levels(level, values, nested)
  result <- apbCatalogR::read_parsed_levels(path)
  runs <- rownames(result$levels[[1L]]$obs)
  design <- read_apb_annotation(annotation, runs)
  input <- .dea_input(result, values, design$samples)
  normalized <- prolfqua::transform_lfqdata(input$lfq, normalization)
  model <- .dea_model(normalized, level, values, nested, key, design$samples)
  fit <- prolfqua::build_contrast_analysis(model$lfq, model$formula, design$contrasts, method)
  contrasts <- as.data.frame(fit$get_contrasts())
  if (!nrow(contrasts)) {
    stop("No estimable contrasts")
  }
  contrasts$contaminant <- contrasts$protein_Id %in% input$contaminants
  contrasts$significant <- !is.na(contrasts$FDR) & contrasts$FDR < 0.1 & abs(contrasts$estimate) > 1
  settings <- list(level = level, values = values, normalization = normalization, method = method)
  settings$assignment <- input$assignment
  settings$input_level <- input$input_level
  if (input$assignment == "prozor") {
    contrasts <- .annotate_groups(contrasts, input$catalog$levels[[input$input_level]]$var)
  }
  .save_dea(path, name, result, settings, design, fit, contrasts, normalized, model$lfq, input)
}

.dea_folder <- function(path, name) {
  if (!dir.exists(path)) {
    stop("Expected an APB Parquet directory")
  }
  if (!is.character(name) || length(name) != 1L || !grepl("^[A-Za-z0-9_][A-Za-z0-9_.-]*$", name)) {
    stop("Use an analysis name with letters, digits, underscores, dots or dashes")
  }
  file.path(path, "prolfquapb", name)
}

.check_levels <- function(level, values, nested) {
  if (!level %in% c("protein", "peptide") || !values %in% c("protein", "peptide")) {
    stop("level and values must be protein or peptide")
  }
  if (level == "peptide" && values != "peptide") {
    stop("Peptide analysis requires peptide values")
  }
  if (nested && (level != "protein" || values != "peptide")) {
    stop("Nested methods need peptide values and protein output")
  }
}

.paired <- function(samples) {
  subject <- samples$subject
  length(unique(subject)) > 1L && !any(.blank(subject)) && all(table(subject, samples$group) > 0L)
}

.input_level <- function(result, values) {
  if (values == "peptide" && !is.null(result$levels$peptidoform_ion$varm$fasta_inference)) {
    return("peptidoform_ion")
  }
  peptide <- result$levels$peptide
  if (values == "peptide" && (is.null(peptide) || .derived_axis(peptide, "peptide"))) {
    return("peptidoform_ion")
  }
  values
}

.inferred <- function(fields, level) {
  level != "protein" && "inferred_protein_assignment" %in% fields$var$keys()
}

.measurement_hierarchy <- function(fields, level) {
  hierarchy <- c(protein_Id = "protein_assignment", peptide_Id = "peptide", precursor_Id = "peptidoform_ion")
  if (.inferred(fields, level)) {
    hierarchy["protein_Id"] <- "inferred_protein_assignment"
  } else if (level == "peptidoform_ion" && !"protein_assignment" %in% fields$var$keys()) {
    # The benchmark assigns each FragPipe ion to its razor protein through the explicit APB key.
    hierarchy["protein_Id"] <- "v:Protein_ID"
  }
  hierarchy
}

.read_measurements <- function(result, catalog, level) {
  fields <- catalog$levels[[level]]
  if (is.null(fields)) {
    stop("The result has no ", level, " level")
  }
  if (.native_axis(result$levels[[level]], level)) {
    hierarchy <- c(protein_Id = "v:protein_Id", peptide_Id = "v:peptide_Id")
    children <- if (level == "protein") "v:nr_children"
    depth <- match(level, c("protein", "peptide"))
    return(LFQData_from_apb(result, level, hierarchy[seq_len(depth)], "X", character(), nr_children = children))
  }
  hierarchy <- .measurement_hierarchy(fields, level)
  depth <- match(level, c("protein", "peptide", "peptidoform_ion"))
  children <- if (level == "protein" && "peptide_count" %in% fields$var$keys()) "peptide_count"
  keys <- fields$layers$keys()
  q <- if (level == "peptidoform_ion" && "q_value" %in% keys) "q_value"
  response <- if ("intensity" %in% keys) "intensity" else "intensity_norm_settings"
  LFQData_from_apb(
    result,
    level,
    hierarchy[seq_len(depth)],
    response,
    character(),
    ident_q_value = q,
    nr_children = children,
    columns = c(decoy = "decoy", contaminant = "contaminant")
  )
}

.dea_input <- function(result, values, samples) {
  catalog <- .apb_catalog(result)
  level <- .input_level(result, values)
  inferred <- .inferred(catalog$levels[[level]], level)
  lfq <- .read_measurements(result, catalog, level)
  data <- lfq$data_long()
  if (.native_axis(result$levels[[level]], level)) {
    data$decoy <- startsWith(data$protein_Id, "REV__")
    data$contaminant <- startsWith(data$protein_Id, "CON__")
  }
  contaminants <- unique(data$protein_Id[which(data$contaminant)])
  proteins <- unique(data$protein_Id)
  peptides <- if (inferred || level == "peptidoform_ion") {
    ids <- unique(data.frame(peptide = data$peptide_Id, protein_assignment = data$protein_Id))
    if (inferred) {
      names(ids)[2L] <- "inferred_protein_assignment"
    }
    ids
  }
  data <- data[data$raw.file %in% samples$file & !data$decoy, ]
  index <- match(data$raw.file, samples$file)
  data$sampleName <- samples$name[index]
  data$G_ <- .group_labels(samples$group)[index]
  factors <- list(G_ = "G_")
  if (.paired(samples)) {
    data$Subject_ <- samples$subject[index]
    factors$Subject_ <- "Subject_"
  }
  lfq <- lfq$with_data(data)$with_config("factors", factors)$with_config("factor_depth", 1L)
  lfq <- lfq$remove_decoys()
  if (length(lfq$get_config()$ident_q_value)) {
    lfq <- lfq$filter_qvalue(0.01)
  }
  lfq <- lfq$remove_small_intensities()
  if (level == "peptidoform_ion") {
    aggregator <- lfq$with_config("hierarchy_depth", 2L)$get_aggregator("topN", N = Inf, func = "sum")
    aggregator$aggregate()
    lfq <- aggregator$lfq_agg$with_config("hierarchy_depth", 1L)
  }
  list(
    lfq = lfq,
    catalog = catalog,
    contaminants = contaminants,
    proteins = proteins,
    peptides = peptides,
    assignment = if (inferred) "prozor" else "vendor",
    input_level = level
  )
}

.dea_model <- function(normalized, level, values, nested, key, samples) {
  formula <- if (.paired(samples)) "~ G_ + Subject_" else "~ G_"
  lfq <- normalized
  if (level == "peptide") {
    lfq <- normalized$with_config("hierarchy_depth", 2L)
  } else if (nested) {
    if (key == "lmer_nested") {
      formula <- paste(formula, "+ (1 | peptide_Id) + (1 | sampleName)")
    }
  } else if (values == "peptide") {
    lfq <- .aggregate_proteins(normalized)
  }
  list(lfq = lfq, formula = formula)
}

.aggregate_proteins <- function(lfq) {
  aggregator <- lfq$get_aggregator("medpolish")
  aggregator$aggregate()
  aggregator$lfq_agg
}

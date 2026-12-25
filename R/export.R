#' Export a saved analysis to Excel or exploreDE
#'
#' The workbook includes every contrast with the available FASTA annotation.
#' An exploreDE file includes the analyzed samples and intensities for the
#' reported features. Its contrast metadata requires two-group comparisons.
#'
#' @inheritParams run_dea
#' @param out New file ending in `.xlsx` or `.h5ad`. The latter requires exploreDE.
#' @return The output path, invisibly.
#' @export
export_dea <- function(path, name, out) {
  if (file.exists(out)) {
    stop("Output already exists: ", out)
  }
  folder <- .dea_folder(path, name)
  settings <- yaml::read_yaml(file.path(folder, "settings.yaml"))
  result <- apbCatalogR::read_parsed_levels(path)
  level <- result$levels[[.storage_level(settings)]]
  data <- .annotate_proteins(.saved_contrasts(level, name), result)
  design <- read_apb_annotation(file.path(folder, "annotation.tsv"), rownames(level$obs))
  switch(
    tolower(tools::file_ext(out)),
    xlsx = writexl::write_xlsx(list(contrasts = data, annotation = .design_table(design)), out),
    h5ad = .explore_file(result, folder, name, data, design, settings, out),
    stop("Expected an .xlsx or .h5ad output file")
  )
  invisible(out)
}

.group_columns <- c(
  "inferred_winning_proteins",
  "inferred_subsumed_proteins",
  "inferred_group_peptide_count",
  "inferred_group_protein_count"
)

.annotate_groups <- function(data, var) {
  rows <- match(data$protein_Id, var[["inferred_protein_assignment"]])
  for (key in .group_columns) {
    data[[key]] <- var[[key]][rows]
  }
  data
}

.annotate_proteins <- function(data, result) {
  if ("inferred_winning_proteins" %in% names(data)) {
    return(data)
  }
  if (!"fasta_proteins_alpha" %in% apbCatalogR::DataCatalog$answering_sets(result)) {
    return(data)
  }
  protein <- result$levels$protein
  if (is.null(protein) || .derived_axis(protein, "protein_assignment")) {
    return(data)
  }
  var <- .apb_catalog(result)$levels$protein$var
  rows <- match(data$protein_Id, var[["protein_assignment"]])
  keys <- c("fasta_gene_names", "fasta_descriptions", "fasta_organism_names")
  for (key in intersect(keys, var$keys())) {
    data[[key]] <- var[[key]][rows]
  }
  data
}

.explore_contrast <- function(expression, groups, model, lod) {
  expr <- str2lang(expression)
  if (!is.call(expr) || !identical(expr[[1L]], as.name("-")) || length(expr) != 3L) {
    stop("exploreDE requires a difference between two groups: ", expression)
  }
  labels <- paste0("G_", .group_labels(groups))
  pair <- match(vapply(as.list(expr)[-1L], deparse1, ""), labels)
  if (anyNA(pair)) {
    stop("exploreDE requires a difference between two groups: ", expression)
  }
  spec <- list(
    factor = "group",
    test = groups[pair[1L]],
    reference = groups[pair[2L]],
    model = model,
    thresholds = list(fdr = 0.1, log2fc = 1)
  )
  spec$detection_limit <- lod
  spec
}

.explore_file <- function(result, folder, name, data, design, settings, out) {
  if (!requireNamespace("exploreDE", quietly = TRUE)) {
    stop("Install exploreDE to write .h5ad files")
  }
  level <- settings$level
  adata <- result$levels[[.storage_level(settings)]]
  suffix <- if (level == settings$values) "_normalized" else "_aggregated"
  layer <- paste0(name, suffix)
  primary <- adata$uns$apb$storage$primary_layer
  x <- if (identical(primary, layer)) adata$X else adata$layers[[layer]]
  axis <- .dea_axis(result, list(catalog = .apb_catalog(result), assignment = settings$assignment), level)
  samples <- design$samples
  rownames(samples) <- samples$file
  ids <- unique(data[[axis$id]])
  x <- t(x[samples$file, match(ids, axis$features), drop = FALSE])
  rownames(x) <- ids
  columns <- c(
    "protein_Id",
    "peptide_Id",
    "contaminant",
    .group_columns,
    "fasta_gene_names",
    "fasta_descriptions",
    "fasta_organism_names"
  )
  features <- data[match(ids, data[[axis$id]]), intersect(columns, names(data)), drop = FALSE]
  rownames(features) <- ids
  de <- split(data, data$contrast)
  de <- lapply(de, function(table) {
    rownames(table) <- table[[axis$id]]
    table
  })
  steps <- jsonlite::read_json(file.path(folder, "record.json"))$steps
  model <- Find(function(step) identical(step$call, "build_model"), steps)
  specs <- lapply(
    design$contrasts[names(de)],
    .explore_contrast,
    groups = unique(samples$group),
    model = data$model_name[1L],
    lod = model$args$lod
  )
  exploreDE::build_explore_h5ad(
    list(intensities = x),
    out,
    omics = "proteomics",
    feature_level = level,
    coldata = samples,
    rowdata = features,
    factors = "group",
    de = de,
    contrasts = specs,
    de_columns = list(effect_log2fc = "estimate", score_pvalue = "p.value", score_fdr = "FDR")
  )
}

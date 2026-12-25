#' Read saved APB contrasts
#'
#' @inheritParams run_dea
#' @return A data frame with the rows reported by [run_dea()].
#' @export
read_dea <- function(path, name) {
  folder <- .dea_folder(path, name)
  settings <- yaml::read_yaml(file.path(folder, "settings.yaml"))
  level <- apbCatalogR::read_parsed_levels(path)$levels[[.storage_level(settings)]]
  .saved_contrasts(level, name)
}

.saved_contrasts <- function(level, name) {
  keys <- names(level$varm)
  prefix <- paste0(name, "_contrast_")
  keep <- startsWith(keys, prefix) & grepl("^[0-9]+$", substring(keys, nchar(prefix) + 1L))
  .stack_contrasts(level$varm[keep])
}

.stack_contrasts <- function(tables) {
  data <- do.call(rbind, unname(tables))
  data <- data[!is.na(data$contrast), , drop = FALSE]
  rownames(data) <- NULL
  data
}

.aligned_layer <- function(data, response, id, runs, features) {
  layer <- matrix(NA_real_, length(runs), length(features), dimnames = list(runs, features))
  cells <- cbind(match(data$raw.file, runs), match(data[[id]], features))
  if (anyNA(cells) || anyDuplicated(cells)) {
    stop("Layer has duplicate cells or identifiers absent from APB axes")
  }
  layer[cells] <- data[[response]]
  layer
}

.contrast_tables <- function(data, name, id, features) {
  labels <- unique(data$contrast)
  tables <- lapply(labels, function(label) {
    rows <- data[data$contrast == label, , drop = FALSE]
    if (anyDuplicated(rows[[id]]) || !all(rows[[id]] %in% features)) {
      stop("Contrast has duplicate features or identifiers absent from APB: ", label)
    }
    table <- rows[match(features, rows[[id]]), , drop = FALSE]
    rownames(table) <- features
    table
  })
  stats::setNames(tables, paste0(name, "_contrast_", seq_along(tables)))
}

# Our new levels have a catalog key as their row identity and no vendor rule.
.derived_axis <- function(adata, key) {
  identical(adata$uns$apb$storage$var_key_columns, key) && !length(adata$uns$apb$parse)
}

# The benchmark's standalone LFQ tables already use prolfqua feature IDs.
.native_axis <- function(adata, level) {
  .derived_axis(adata, paste0(level, "_Id"))
}

.storage_level <- function(settings, level = settings$level) {
  if (identical(settings$assignment, "prozor")) paste0("prozor_", level) else level
}

.dea_axis <- function(result, input, level) {
  storage <- .storage_level(input, level)
  adata <- result$levels[[storage]]
  key <- if (level == "peptide") {
    "peptide"
  } else if (identical(input$assignment, "prozor")) {
    "inferred_protein_assignment"
  } else {
    "protein_assignment"
  }
  var <- NULL
  if (is.null(adata)) {
    var <- if (level == "protein") stats::setNames(data.frame(input$proteins), key) else input$peptides
    features <- labels <- var[[key]]
  } else {
    labels <- rownames(adata$var)
    features <- if (.derived_axis(adata, key) || .native_axis(adata, level)) {
      labels
    } else {
      input$catalog$levels[[storage]]$var[[key]]
    }
  }
  if (anyDuplicated(features)) {
    stop("The APB ", level, " key does not uniquely identify features")
  }
  list(features = features, labels = labels, var = var, id = paste0(level, "_Id"))
}

.dea_layer <- function(lfq, axis, runs, name) {
  layer <- .aligned_layer(lfq$data_long(), lfq$response(), axis$id, runs, axis$features)
  colnames(layer) <- axis$labels
  stats::setNames(list(layer), name)
}

.save_dea <- function(path, name, result, settings, design, fit, contrasts, normalized, modeled, input) {
  level <- settings$level
  values <- settings$values
  runs <- rownames(result$levels[[1L]]$obs)
  axis <- .dea_axis(result, input, level)
  tables <- .contrast_tables(contrasts, name, axis$id, axis$features)
  tables <- lapply(tables, function(table) {
    rownames(table) <- axis$labels
    table
  })
  source <- if (values == level) axis else .dea_axis(result, input, values)
  norm <- .dea_layer(normalized, source, runs, paste0(name, "_normalized"))
  if (values == level) {
    layers <- norm
  } else {
    # Nested models fit peptides. Save protein summaries for viewing only.
    if (length(modeled$hierarchy_keys()) > 1L) {
      modeled <- .aggregate_proteins(normalized)
    }
    layers <- .dea_layer(modeled, axis, runs, paste0(name, "_aggregated"))
  }
  folder <- .dea_folder(path, name)
  if (!dir.create(folder, recursive = TRUE)) {
    stop("Cannot create analysis folder ", folder)
  }
  on.exit(unlink(folder, recursive = TRUE))
  yaml::write_yaml(settings, file.path(folder, "settings.yaml"))
  utils::write.table(
    .design_table(design),
    file.path(folder, "annotation.tsv"),
    sep = "\t",
    row.names = FALSE,
    na = "",
    qmethod = "double"
  )
  prolfqua::write_record(fit, file.path(folder, "record.json"))
  additions <- list()
  if (values != level) {
    additions[[.storage_level(settings, values)]] <- list(layers = norm, var = source$var)
  }
  additions[[.storage_level(settings)]] <- list(layers = layers, varm = tables, var = axis$var)
  if (identical(settings$assignment, "prozor")) {
    for (key in names(additions)) {
      additions[[key]]$identity <- names(additions[[key]]$var)[1L]
    }
  }
  apbCatalogR::append_parquet(path, additions)
  on.exit(NULL)
  .stack_contrasts(tables)
}

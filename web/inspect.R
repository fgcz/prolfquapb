# The same inspection serves staged benchmark results and uploaded APB directories.
save_json <- function(data, file) {
  jsonlite::write_json(data, file, auto_unbox = TRUE, na = "null", null = "null", digits = NA)
}

inspect <- function(
  folder,
  label,
  group_key = NULL,
  control = NULL,
  result = apbCatalogR::read_parsed_levels(file.path(folder, "result.parquet"))
) {
  types <- names(Filter(function(x) length(x$uns$apb$parse) > 0L, result$levels))
  level <- intersect(c("peptide", "protein", "peptidoform_ion"), types)[1]
  if (is.na(level)) {
    stop("No peptide, protein or precursor measurements")
  }
  catalog <- apbCatalogR::DataCatalog$new(result, "abundance_alpha")
  measurements <- catalog$levels[[level]]
  if (is.null(group_key)) {
    a <- prolfquapb::annotation_template(result)
  } else {
    files <- measurements$obs_names
    a <- data.frame(file = files, name = files, group = measurements$obs[[group_key]], subject = "", CONTROL = "")
  }
  if (!is.null(control)) {
    a$CONTROL <- ifelse(a$group == control, "C", "T")
  }
  a[is.na(a)] <- ""
  save_json(a, file.path(folder, "annotation.json"))
  keys <- measurements$layers$keys()
  key <- if ("intensity" %in% keys) "intensity" else "intensity_norm_settings"
  x <- measurements$layers[[key]]
  x <- x[match(a$file, measurements$obs_names), , drop = FALSE]
  x[x <= 0] <- NA_real_
  x <- log2(x)
  complete <- x[, colSums(is.na(x)) == 0, drop = FALSE]
  pca <- NULL
  if (ncol(complete) >= 2 && nrow(complete) >= 3) {
    fit <- stats::prcomp(complete, rank. = 2)
    pca <- list(coords = unname(fit$x), variance = round(100 * fit$sdev[1:2]^2 / sum(fit$sdev^2), 1))
  }
  quantiles <- t(apply(x, 1, stats::quantile, probs = seq(0, 1, 0.01), na.rm = TRUE))
  qc <- list(
    level = level,
    pca = pca,
    quantiles = unname(quantiles),
    missing = unname(round(rowMeans(is.na(x)) * 100, 2)),
    correlation = unname(round(stats::cor(t(x), use = "pairwise.complete.obs"), 4))
  )
  save_json(qc, file.path(folder, "plots.json"))
  info <- list(label = label, levels = lapply(result$levels, function(x) nrow(x$var)), runs = nrow(a))
  save_json(info, file.path(folder, "info.json"))
  info
}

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
  level <- overview_level(result)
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
  save_json(overview(result, a$file), file.path(folder, "overview.json"))
  info <- list(label = label, levels = lapply(result$levels, function(x) nrow(x$var)), runs = nrow(a))
  save_json(info, file.path(folder, "info.json"))
  info
}

overview_level <- function(result) {
  types <- names(Filter(function(x) length(x$uns$apb$parse) > 0L, result$levels))
  level <- intersect(c("peptide", "protein", "peptidoform_ion"), types)[1]
  if (is.na(level)) {
    stop("No peptide, protein or precursor measurements")
  }
  level
}

# All runs in the original annotation order, including runs subsequently excluded.
overview <- function(result, files) {
  level <- overview_level(result)
  fields <- apbCatalogR::DataCatalog$new(result, "abundance_alpha")$levels[[level]]
  key <- if ("intensity" %in% fields$layers$keys()) "intensity" else "intensity_norm_settings"
  x <- fields$layers[[key]][match(files, fields$obs_names), , drop = FALSE]
  x[x <= 0] <- NA_real_
  hierarchy <- c(protein_Id = "protein_assignment", peptide_Id = "peptide", precursor_Id = "peptidoform_ion")
  depth <- match(level, c("protein", "peptide", "peptidoform_ion"))
  lfq <- prolfquapb::LFQData_from_apb(result, level, hierarchy[seq_len(depth)], key, character())
  data <- lfq$data_long()
  data <- data[which(data[[lfq$response()]] > 0), ]
  counts <- lfq$with_data(data)$get_summariser()$hierarchy_counts_sample()
  counts <- counts[match(files, counts$sampleName), -1, drop = FALSE]
  counts[is.na(counts)] <- 0L
  names(counts) <- sub("_Id$", "", names(counts))
  x <- log2(x)
  list(
    level = level,
    counts = counts,
    features = ncol(x),
    complete = sum(colSums(is.na(x)) == 0),
    patterns = detection_patterns(x),
    pca = sample_pca(t(x)),
    quantiles = unname(t(apply(x, 1, stats::quantile, probs = seq(0, 1, 0.01), na.rm = TRUE))),
    missing = unname(round(rowMeans(is.na(x)) * 100, 2)),
    correlation = unname(round(stats::cor(t(x), use = "pairwise.complete.obs"), 4))
  )
}

# A row stands for all features observed in the same set of runs.
detection_patterns <- function(x) {
  detected <- t(1L * !is.na(x))
  keys <- do.call(paste0, unname(as.list(as.data.frame(detected))))
  freq <- head(sort(table(keys), decreasing = TRUE), 24)
  data.frame(pattern = names(freq), count = as.integer(freq))
}

sample_pca <- function(x) {
  x <- x[stats::complete.cases(x), , drop = FALSE]
  if (ncol(x) < 3L || nrow(x) < 2L) {
    return(NULL)
  }
  fit <- stats::prcomp(t(x), rank. = 2)
  if (sum(fit$sdev^2) == 0) {
    return(NULL)
  }
  list(coords = unname(fit$x), variance = round(100 * fit$sdev[1:2]^2 / sum(fit$sdev^2), 1), features = nrow(x))
}

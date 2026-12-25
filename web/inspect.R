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
  save_json(overview(result, a$file), file.path(folder, "sample-qc.json"))
  info <- list(label = label, levels = lapply(result$levels, function(x) nrow(x$var)), runs = nrow(a))
  info$inference <- result$levels[[level]]$uns$apb$fasta$result$protein_inference
  save_json(info, file.path(folder, "info.json"))
  info
}

overview_level <- function(result) {
  if (!is.null(result$levels$peptidoform_ion$varm$fasta_inference)) {
    return("peptidoform_ion")
  }
  types <- Filter(
    function(level) {
      axis <- result$levels[[level]]
      length(axis$uns$apb$parse) > 0L || prolfquapb:::.native_axis(axis, level)
    },
    names(result$levels)
  )
  level <- intersect(c("peptide", "protein", "peptidoform_ion"), types)[1]
  if (is.na(level)) {
    stop("No peptide, protein or precursor measurements")
  }
  level
}

overview_intensities <- function(result, files, level) {
  fields <- apbCatalogR::DataCatalog$new(result, "abundance_alpha")$levels[[level]]
  values <- if (prolfquapb:::.native_axis(result$levels[[level]], level)) {
    fields$X
  } else {
    key <- if ("intensity" %in% fields$layers$keys()) "intensity" else "intensity_norm_settings"
    fields$layers[[key]]
  }
  x <- values[match(files, fields$obs_names), , drop = FALSE]
  x[x <= 0] <- NA_real_
  x
}

# All runs in the original annotation order, including runs subsequently excluded.
overview <- function(result, files) {
  level <- overview_level(result)
  raw <- overview_intensities(result, files, level)
  lfq <- prolfquapb:::.read_measurements(result, prolfquapb:::.apb_catalog(result), level)
  data <- lfq$data_long()
  data <- data[which(data[[lfq$response()]] > 0), ]
  counts <- lfq$with_data(data)$get_summariser()$hierarchy_counts_sample()
  counts <- counts[match(files, counts$sampleName), -1, drop = FALSE]
  counts[is.na(counts)] <- 0L
  names(counts) <- sub("_Id$", "", names(counts))
  x <- log2(raw)
  observed <- colSums(!is.na(x))
  list(
    level = level,
    counts = counts,
    features = ncol(x),
    complete = sum(observed == nrow(x)),
    unmeasured = sum(observed == 0L),
    heatmap = missing_heatmap(x),
    pca = sample_pca(t(x)),
    quantiles = unname(t(apply(x, 1, stats::quantile, probs = seq(0, 1, 0.01), na.rm = TRUE))),
    missing = unname(round(rowMeans(is.na(x)) * 100, 2)),
    correlation = unname(round(stats::cor(t(x), use = "pairwise.complete.obs"), 4))
  )
}

# Match prolfqua's na_heatmap: incomplete features only, evenly sampled before binary clustering.
missing_heatmap <- function(x) {
  ids <- which(colSums(is.na(x)) > 0L)
  if (length(ids) > 10000L) {
    ids <- ids[round(seq(1, length(ids), length.out = 10000))]
  }
  if (!length(ids)) {
    return(list(rows = list()))
  }
  m <- is.na(x[, ids, drop = FALSE])
  runs <- seq_len(nrow(x))
  tree <- NULL
  if (length(runs) > 1L) {
    fit <- stats::hclust(stats::dist(m, method = "binary"))
    runs <- fit$order
    tree <- list(merge = fit$merge, height = as.list(fit$height))
  }

  # Identical rows merge at distance zero. Cluster them once and expand them in the display.
  keys <- do.call(paste0, unname(as.list(as.data.frame(t(m) * 1L))))
  first <- !duplicated(keys)
  rows <- seq_along(ids)
  if (sum(first) > 1L) {
    fit <- stats::hclust(stats::dist(t(m[, first, drop = FALSE]), method = "binary"))
    rows <- order(match(keys, keys[first][fit$order]))
  }
  list(
    runs = as.list(runs),
    tree = tree,
    rows = as.list(keys[rows]),
    labels = as.list(colnames(m)[rows])
  )
}

density_curve <- function(y) {
  y <- y[is.finite(y)]
  if (length(y) < 2L) {
    return(NULL)
  }
  fit <- stats::density(y, n = 160)
  list(x = signif(fit$x, 6), y = signif(fit$y, 5))
}

missing_by_group <- function(x, groups) {
  unname(lapply(split(seq_len(nrow(x)), groups), function(runs) {
    values <- x[runs, , drop = FALSE]
    missing <- colSums(is.na(values))
    intensity <- log10(colMeans(values, na.rm = TRUE))
    list(
      counts = tabulate(missing + 1L, nbins = length(runs) + 1L),
      density = lapply(seq_along(runs) - 1L, function(k) density_curve(intensity[missing == k]))
    )
  }))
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

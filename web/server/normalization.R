# Matrices here have features in rows and included samples in annotation order.
row_sd <- function(x) {
  n <- rowSums(!is.na(x))
  spread <- sqrt(rowSums((x - rowMeans(x, na.rm = TRUE))^2, na.rm = TRUE) / (n - 1))
  spread[n < 2] <- NA_real_
  spread
}

# Equal probability intervals keep the violin payload bounded for large APB inputs.
spread_summary <- function(raw, logged, normalized, groups) {
  sets <- c(split(seq_along(groups), groups), list(seq_along(groups)))
  quantiles <- function(y) {
    y <- y[is.finite(y)]
    if (!length(y)) {
      return(list())
    }
    unname(signif(stats::quantile(y, seq(0, 1, length.out = 201)), 5))
  }
  unname(lapply(seq_along(sets), function(i) {
    cols <- sets[[i]]
    x <- raw[, cols, drop = FALSE]
    list(
      group = if (i == length(sets)) "All samples" else names(sets)[i],
      cv = quantiles(row_sd(x) / rowMeans(x, na.rm = TRUE)),
      log2 = quantiles(row_sd(logged[, cols, drop = FALSE])),
      normalized = quantiles(row_sd(normalized[, cols, drop = FALSE]))
    )
  }))
}

density_curves <- function(x) {
  lapply(seq_len(ncol(x)), function(i) density_curve(x[, i]))
}

mean_sd <- function(x) {
  sd <- row_sd(x)
  ids <- which(is.finite(sd))
  if (length(ids) > 2000) {
    ids <- ids[round(seq(1, length(ids), length.out = 2000))]
  }
  unname(signif(cbind(rowMeans(x[ids, , drop = FALSE], na.rm = TRUE), sd[ids]), 5))
}

# Match prolfqua's mean-SD plot by fitting LOESS to the points on display.
smooth_sd <- function(points) {
  intensity <- points[, 1]
  if (length(unique(intensity)) < 6L) {
    return(NULL)
  }
  fit <- stats::loess(spread ~ intensity, data.frame(intensity, spread = points[, 2]))
  grid <- seq(min(intensity), max(intensity), length.out = 80)
  list(x = grid, y = unname(stats::predict(fit, grid)))
}

sample_fill <- function(x) {
  limits <- apply(x, 2, stats::quantile, probs = 0.01, na.rm = TRUE)
  gaps <- which(is.na(x), arr.ind = TRUE)
  x[gaps] <- limits[gaps[, 2]]
  x
}

# Choose rows once from the observed values and keep the same order in both displays.
sample_views <- function(x) {
  filled <- sample_fill(x)
  sd <- row_sd(x)
  ids <- head(order(sd, decreasing = TRUE, na.last = NA), 100)
  ids <- ids[sd[ids] > 0]
  z <- function(y) t(scale(t(y[ids, , drop = FALSE])))
  observed <- z(x)
  imputed <- z(filled)
  row_order <- if (length(ids) > 1) stats::hclust(stats::dist(imputed))$order else seq_along(ids)
  list(
    features = as.list(rownames(x)[ids[row_order]]),
    observed = unname(round(observed[row_order, , drop = FALSE], 3)),
    imputed = unname(round(imputed[row_order, , drop = FALSE], 3)),
    pca = sample_pca(x),
    filledPca = sample_pca(filled),
    missing = unname(colSums(is.na(x)))
  )
}

# Use the same reproducible subset and splits for each transformation of the same input.
check_normalization <- function(lfq, groups, calibration) {
  if (length(unique(groups)) < 2 || length(groups) - length(unique(groups)) < 2) {
    return(NULL)
  }
  keys <- lfq$hierarchy()
  set.seed(1)
  ids <- sample.int(nrow(keys), min(1000L, nrow(keys)))
  subset <- lfq$get_subset(keys[ids, , drop = FALSE])
  fit <- prolfqua::summarize_variance_explained(subset, "~ G_")
  pooled <- prolfqua::pooled_variance_explained(fit)
  stats <- list(eta = pooled$eta2[pooled$term == "G_"], used = sum(fit$term == "G_"), sampled = length(ids))
  if (calibration) {
    splits <- prolfqua::null_split_check(subset, method = "limma", strata = "G_", n_splits = 10, seed = 1)
    stats$null <- list(
      splits = nrow(splits),
      p05 = median(splits$p_below_0.05),
      fdr = max(splits$n_FDR_below_0.05),
      ks = median(splits$ks_D)
    )
  }
  stats
}

normalization_preview <- function(root, request) {
  result <- apbCatalogR::read_parsed_levels(file.path(root, "result.parquet"))
  files <- rownames(result$levels[[1]]$obs)
  samples <- prolfquapb:::.check_samples(request$samples, files)
  input <- prolfquapb:::.dea_input(result, request$values, samples)$lfq
  norm <- prolfqua::transform_lfqdata(input, request$normalization)
  if (request$values == "peptide") {
    norm <- norm$with_config("hierarchy_depth", 2L)
  }
  raw <- input$data_wide(as.matrix = TRUE)$data
  x <- norm$data_wide(as.matrix = TRUE)$data
  x <- x[, samples$name, drop = FALSE]
  raw <- raw[rownames(x), samples$name, drop = FALSE]
  if (any(colSums(is.finite(x)) == 0)) {
    stop("Exclude runs without measured values.")
  }
  logged <- log2(raw)
  before <- mean_sd(logged)
  after <- mean_sd(x)
  list(
    features = nrow(x),
    before = density_curves(logged),
    after = density_curves(x),
    spread = spread_summary(raw, logged, x, samples$group),
    meanBefore = before,
    meanAfter = after,
    trendBefore = smooth_sd(before),
    trendAfter = smooth_sd(after),
    views = sample_views(x),
    check = check_normalization(norm, samples$group, request$calibration)
  )
}

library(testthat)
source("server/archive.R")
source("server/store.R")

test_that("manifest paths stay inside an uploaded APB directory", {
  levels <- list(protein = list(obs = list(file = "../outside")))
  expect_error(check_manifest(list(format = "apb2-parsed-levels-parquet", levels = levels)), "path")
})

test_that("unused workspaces expire after 30 days", {
  dir <- withr::local_tempdir()
  old <- file.path(dir, token())
  recent <- token()
  dir.create(old)
  dir.create(file.path(dir, recent))
  Sys.setFileTime(old, Sys.time() - 30 * 86400 - 1)
  sweep_workspaces(dir, function(root) FALSE)
  expect_identical(workspace_ids(dir), recent)
})

test_that("an APB ZIP retains rerun files only in the analysis folder", {
  root <- withr::local_tempdir()
  dir <- file.path(root, "x.parquet", "prolfquapb", "one")
  dir.create(dir, recursive = TRUE)
  meta <- list(format = "apb2-parsed-levels-parquet", levels = list(protein = list(directory = "protein")))
  jsonlite::write_json(meta, file.path(root, "x.parquet", "manifest.json"), auto_unbox = TRUE)
  files <- c("annotation.tsv", "settings.yaml", "record.json")
  for (file in files) {
    writeLines(file, file.path(dir, file))
  }
  writeLines("extra", file.path(root, "x.parquet", "settings.yaml"))
  zip::zip(file.path(root, "upload.zip"), "x.parquet", root = root, mode = "mirror")
  unpack(root)
  result <- file.path(root, "result.parquet")
  for (file in files) {
    expect_identical(readLines(file.path(result, "prolfquapb", "one", file)), file)
  }
  expect_false(file.exists(file.path(result, "settings.yaml")))
})

source("inspect.R")
source("server/normalization.R")

test_that("mean vs SD uses the report LOESS on the displayed points", {
  x <- seq(1, 12, length.out = 2150)
  points <- mean_sd(cbind(x, x + sin(x), x + 1))
  line <- smooth_sd(points)
  expect_equal(nrow(points), 2000L)
  expect_equal(range(line$x), range(points[, 1]))
  expect_true(all(diff(line$x) > 0))
  fit <- loess(sd ~ intensity, data.frame(intensity = points[, 1], sd = points[, 2]))
  expect_equal(line$y, unname(predict(fit, line$x)))
  expect_null(smooth_sd(points[1:2, ]))
  expect_null(smooth_sd(cbind(rep(3, 50), 1:50)))
})

test_that("the heatmap keeps one row per incomplete feature and the original sample indices", {
  x <- rbind(c(1, 2, NA, 1, NA, 4), c(2, NA, 1, NA, NA, 3), c(NA, 4, 7, 3, NA, 2))
  colnames(x) <- letters[1:6]
  map <- missing_heatmap(x)
  expect_equal(sort(unlist(map$runs)), 1:3)
  expect_equal(sort(unlist(map$rows)), c("001", "010", "010", "100", "111"))
  expect_equal(unlist(map$labels)[unlist(map$rows) == "111"], "e")
  expect_equal(unlist(map$runs), hclust(dist(is.na(x[, 1:5]), method = "binary"))$order)
  expect_length(missing_heatmap(matrix(1, 3, 4))$rows, 0L)
  expect_length(missing_heatmap(x[, 1, drop = FALSE])$rows, 1L)
  expect_length(missing_heatmap(x[, rep(1:4, 3000)])$rows, 10000L)
})

test_that("group summaries include features absent in one group but omit those without a mean from densities", {
  x <- rbind(c(2, 4, NA, 1), c(6, NA, NA, 7), c(NA, 4, 7, 3))
  summary <- missing_by_group(x, c(1, 1, 2))
  expect_equal(summary[[1]]$counts, c(2, 1, 1))
  expect_equal(summary[[2]]$counts, c(3, 1))
  expect_length(summary[[1]]$density, 2)
  expect_null(summary[[1]]$density[[2]])
  expect_equal(summary[[1]]$density[[1]]$x, signif(density(log10(c(4, 4)), n = 160)$x, 6))
})

test_that("sample filling uses each column's own first percentile and leaves the observations intact", {
  x <- cbind(c(1, NA, 5), c(NA, 2, 12), c(7, 4, 6))
  rownames(x) <- letters[1:3]
  filled <- sample_fill(x)
  expect_equal(filled[!is.na(x)], x[!is.na(x)])
  expect_equal(as.numeric(filled[is.na(x)]), c(1.04, 2.1))
  views <- sample_views(x)
  expect_equal(sum(is.na(x)), 2)
  expect_equal(views$missing, c(1, 1, 0))
  expect_equal(sum(is.na(views$observed)), 2)
  expect_false(anyNA(views$imputed))
  expect_null(views$pca)
  expect_equal(views$filledPca$features, 3)
  expected <- t(scale(t(x[unlist(views$features), ])))
  expect_equal(as.vector(views$observed), as.vector(round(expected, 3)))
})

test_that("variability uses measured replicates and the sample standard deviation", {
  x <- rbind(c(2, 4, 8, NA), c(NA, 4, 8, 16))
  summary <- spread_summary(x, log2(x), log2(x) * 2, c("A", "A", "B", "B"))
  expect_equal(summary[[1]]$cv[101], signif(sd(c(2, 4)) / 3, 5))
  expect_equal(summary[[2]]$log2[101], signif(sd(c(3, 4)), 5))
  expect_equal(summary[[3]]$normalized[101], 2)
})

source("server/examples.R")

source("server/validation.R")
test_that("only indexed public results are prepared, outside private workspaces", {
  root <- withr::local_tempdir()
  entry <- list(id = "pb_01", studio = "artifacts/run/revision/scored.h5mu")
  expect_identical(example_entry(list(entry), "pb_01"), entry)
  expect_error(example_entry(list(entry), "pb_02"), "Unknown")
  expect_error(example_entry(list(entry), "../pb_01"), "Unknown")
  expect_identical(example_path(entry, root), file.path(root, ".benchmarks", "revision"))
  expect_identical(example_path(list(id = "local"), root), file.path("examples", "local"))
})

test_that("the Studio catalogue requires reviewed ion measurements and protein assignments", {
  rule <- list(
    software = "DIA-NN",
    pattern = "^2\\..*",
    fields = list(
      "ProForma_peptide",
      "ProForma_ion",
      "Protein_Group",
      "Precursor_Quantity",
      "apb_Decoy",
      "apb_Contaminant"
    )
  )
  available <- studio_coverage()
  expect_true(compatible_ions(rule, available))
  rule$fields <- setdiff(rule$fields, "Protein_Group")
  expect_false(compatible_ions(rule, available))
  evidence <- list(assigned = 1L, inferred_groups = 1L)
  expect_true(compatible_ions(rule, available, evidence))
  expect_false(compatible_ions(rule, available, list(assigned = 0L, inferred_groups = 0L)))
  rule$pattern <- "unknown"
  expect_false(compatible_ions(rule, available, evidence))
})

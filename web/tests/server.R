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

test_that("the most frequent detection patterns retain the annotation order", {
  x <- rbind(c(1, 2, NA, 1), c(2, NA, 1, NA), c(NA, 4, 7, 3))
  expect_equal(detection_patterns(x)$pattern[1], "101")
  expect_equal(detection_patterns(x)$count, c(2L, 1L, 1L))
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

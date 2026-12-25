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

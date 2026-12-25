test_that("layers and contrasts are placed by APB identity, including excluded runs and filtered features", {
  data <- data.frame(raw.file = c("b", "a"), protein_Id = c("P", "Q"), value = c(2, 3))
  x <- .aligned_layer(data, "value", "protein_Id", c("a", "b", "c"), c("Q", "R", "P"))
  expect_equal(x["b", "P"], 2)
  expect_equal(x["a", "Q"], 3)
  expect_true(all(is.na(x["c", ])))
  expect_true(all(is.na(x[, "R"])))
  expect_error(.aligned_layer(data, "value", "protein_Id", c("a", "b"), "Q"), "absent")
  stats <- data.frame(protein_Id = c("P", "Q"), contrast = "first", estimate = c(5, 8))
  tables <- .contrast_tables(stats, "trial", "protein_Id", c("Q", "R", "P"))
  expect_equal(tables$trial_contrast_1$estimate, c(8, NA, 5))
  expect_identical(rownames(tables$trial_contrast_1), c("Q", "R", "P"))
  expect_error(.contrast_tables(stats, "trial", "protein_Id", "P"), "absent")
})

test_that("paired models require repeated subjects across groups", {
  a <- data.frame(group = rep(c("C", "T"), each = 2), subject = c("1", "2", "1", "2"))
  expect_true(.paired(a))
  expect_false(.paired(transform(a, subject = "1")))
  expect_false(.paired(transform(a, subject = 1:4)))
  expect_false(.paired(a["group"]))
})

test_that("invalid destinations and designs fail without adding a DEA", {
  path <- apb_test_result("edge-prolfquapp.parquet")
  a <- annotation_template(path)
  expect_error(run_dea(path, "../test", a), "name")
  expect_error(run_dea(path, "trial", a, method = "limmmma"), "Unknown method: limmmma")
  expect_error(run_dea(path, "trial", a), "CONTROL")
  expect_false(dir.exists(file.path(path, "prolfquapb")))
})

test_that("a subsequent fit reuses the protein axis created by the first", {
  path <- apb_test_result("maxquant_wide-peptide.parquet")
  x <- apbCatalogR::read_parsed_levels(path)$levels$peptide$X
  var <- data.frame(protein_assignment = c("v0", "v1", "v2"))
  colnames(x) <- var$protein_assignment
  apbCatalogR::append_parquet(path, list(protein = list(layers = list(first = x), var = var)))
  result <- apbCatalogR::read_parsed_levels(path)
  input <- list(catalog = .apb_catalog(result))
  expect_identical(.dea_axis(result, input, "protein")$features, colnames(x))
})

test_that("precursor data supplies peptides when the software wrote no peptide table", {
  path <- apb_test_result("edge-prolfquapp.parquet")
  result <- apbCatalogR::read_parsed_levels(path)
  expect_equal(.input_level(result, "peptide"), "peptidoform_ion")
})

test_that("benchmark primary axes keep their native protein and peptide identifiers", {
  for (level in c("protein", "peptide")) {
    key <- paste0(level, "_Id")
    axis <- list(
      uns = list(apb = list(storage = list(var_key_columns = key))),
      var = data.frame(row.names = c("X", "Y"))
    )
    result <- list(levels = stats::setNames(list(axis), level))
    expect_true(.native_axis(axis, level))
    expect_equal(.dea_axis(result, list(), level)$features, c("X", "Y"))
    axis$uns$apb$parse <- list(version = "1")
    expect_false(.native_axis(axis, level))
  }
})

test_that("inferred groups use only assigned ions and preserve vendor axes", {
  result <- apbCatalogR::read_parsed_levels(apb_test_result("edge-inference.parquet"))
  catalog <- .apb_catalog(result)
  level <- .input_level(result, "peptide")
  expect_identical(level, "peptidoform_ion")
  data <- .read_measurements(result, catalog, level)$data_long()
  expect_equal(data$protein_Id, rep("P1;P2", 2L))
  annotated <- .annotate_groups(data, catalog$levels[[level]]$var)
  expect_equal(annotated$inferred_subsumed_proteins, rep("P3", 2L))
  expect_equal(annotated$inferred_group_protein_count, c(3, 3))
  result$levels$protein <- list(var = data.frame(protein_assignment = "vendor"))
  input <- list(assignment = "prozor", proteins = unique(data$protein_Id))
  axis <- .dea_axis(result, input, "protein")
  expect_named(axis$var, "inferred_protein_assignment")
  expect_identical(axis$features, "P1;P2")
  expect_identical(.storage_level(input, "protein"), "prozor_protein")
  expect_identical(.storage_level(list(level = "protein")), "protein")
})

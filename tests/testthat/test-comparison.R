test_that("saved DEAs align by feature and contrast and report sign conflicts", {
  path <- apb_test_result("edge-two-levels.parquet")
  protein <- apbCatalogR::read_parsed_levels(path)$levels$protein
  a <- data.frame(
    protein_Id = rownames(protein$var),
    contrast = "treated",
    estimate = c(2, 1, 0),
    statistic = c(4, 3, 0),
    p.value = c(0.01, 0.02, 1),
    FDR = c(0.02, 0.03, 1),
    row.names = rownames(protein$var)
  )
  b <- a
  b$estimate[1] <- -2
  b[2, ] <- NA
  tables <- list(one_contrast_1 = a, two_contrast_1 = b)
  apbCatalogR::append_parquet(path, list(protein = list(varm = tables)))
  for (name in c("one", "two", "other")) {
    folder <- .dea_folder(path, name)
    dir.create(folder, recursive = TRUE)
    yaml::write_yaml(list(level = if (name == "other") "peptide" else "protein"), file.path(folder, "settings.yaml"))
  }
  comparison <- compare_deas(path, c("one", "two"))
  expect_equal(nrow(comparison$aligned()), 6L)
  expect_equal(sum(comparison$conflicts()$sign_conflict), 1L)
  expect_equal(sum(comparison$coverage()$pairs), 3L)
  expect_error(compare_deas(path, c("one", "other")), "same level")
  expect_error(compare_deas(path, c("one", "one")), "distinct")
})

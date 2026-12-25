test_that("exploreDE comparison metadata uses the expression, not the contrast label", {
  groups <- c("control", "treated-1")
  spec <- .explore_contrast("G_treated_1 - G_control", groups, "limma", NULL)
  expect_identical(spec$test, "treated-1")
  expect_identical(spec$reference, "control")
  expect_identical(spec$model, "limma")
  expect_error(.explore_contrast("x - (y - z)", groups, "limma", NULL), "two groups")
})

test_that("available FASTA annotations follow protein IDs without filtering contrasts", {
  result <- apbCatalogR::read_parsed_levels(apb_test_result("edge-fasta-proteins.parquet"))
  ids <- .apb_catalog(result)$levels$protein$var[["protein_assignment"]]
  stats <- data.frame(protein_Id = c(ids[2], "unmatched", ids[1]))
  annotated <- .annotate_proteins(stats, result)
  expect_identical(annotated$protein_Id, stats$protein_Id)
  expect_identical(annotated$fasta_gene_names, c("KRT1;KRT2", NA, "ALB"))
  expect_identical(annotated$fasta_descriptions, c("Keratin 1;Keratin 2", NA, "Albumin"))
})

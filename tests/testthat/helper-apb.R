apb_test_result <- function(name) {
  results <- withr::local_tempdir(.local_envir = parent.frame())
  utils::untar(system.file("extdata", "test-bundle", "results.tar.gz", package = "apbCatalogR"), exdir = results)
  file.path(results, name)
}

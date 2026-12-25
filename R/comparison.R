#' Compare saved analyses on the same level
#'
#' @inheritParams run_dea
#' @param analyses Names of two or more analyses with the same contrast names.
#' @return A [prolfqua::ContrastsComparison] with `aligned()`, `coverage()` and
#'   `conflicts()` methods. Comparison status uses an FDR threshold of 0.1.
#' @export
compare_deas <- function(path, analyses) {
  if (length(analyses) < 2L || anyDuplicated(analyses)) {
    stop("Supply at least two distinct analysis names")
  }
  settings <- lapply(analyses, function(name) {
    yaml::read_yaml(file.path(.dea_folder(path, name), "settings.yaml"))
  })
  levels <- vapply(settings, .storage_level, character(1))
  if (length(unique(levels)) != 1L) {
    stop("Only analyses at the same level with the same protein assignment can be compared")
  }
  level <- levels[[1L]]
  adata <- apbCatalogR::read_parsed_levels(path)$levels[[level]]
  id <- paste0(settings[[1L]]$level, "_Id")
  tables <- lapply(analyses, function(name) {
    prolfqua::contrasts_table(.saved_contrasts(adata, name), feature_id = id, model_name = name)
  })
  prolfqua::ContrastsComparison$new(stats::setNames(tables, analyses), fdr_threshold = 0.1)
}

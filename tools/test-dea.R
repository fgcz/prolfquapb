# Run from this checkout against the local QExactive MaxQuant benchmark result.
devtools::load_all()
source_path <- "../prolfquabenchmark/results/zenodo_benchmark/inputs/QExactive_MaxQuant/result.parquet"
work <- withr::local_tempdir()
stopifnot(file.copy(source_path, work, recursive = TRUE))
path <- file.path(work, "result.parquet")
a <- annotation_template(path)
a$CONTROL <- ifelse(a$group == "A", "C", "T")
original <- apbCatalogR::read_parsed_levels(path)
for (case in c("protein", "nested", "peptide", "software")) {
  samples <- if (case == "software") a[-1, ] else a
  level <- if (case == "peptide") "peptide" else "protein"
  method <- if (case == "nested") "ropeca_nested" else "limma"
  values <- if (case == "software") "protein" else "peptide"
  first <- run_dea(path, case, samples, level, values, normalization = "robscale_lowcv", method = method)
  saved <- read_dea(path, case)
  stopifnot(nrow(first) > 0L, identical(first, saved), !any(prolfqua::is_decoy(first$protein_Id)))
  folder <- file.path(path, "prolfquapb", case)
  args <- yaml::read_yaml(file.path(folder, "settings.yaml"))
  second <- do.call(run_dea, c(list(path, paste0(case, "2"), file.path(folder, "annotation.tsv")), args))
  stopifnot(identical(first, second), identical(first, read_dea(path, case)))
  message(case, " identical on refit: ", nrow(first))
}
after <- apbCatalogR::read_parsed_levels(path)
stopifnot(
  identical(original$levels$peptide$X, after$levels$peptide$X),
  identical(original$levels$protein$X, after$levels$protein$X),
  all(is.na(after$levels$protein$layers$software_normalized[1, ]))
)

# DIA-NN supplies precursors but no peptide table. Both analyses must use
# original precursor measurements, even after a peptide level has been added.
plasma <- "../prolfquabenchmark/results/zenodo_benchmark/inputs/Plasma_DIANN/result.parquet"
dia_dir <- withr::local_tempdir()
stopifnot(file.copy(plasma, dia_dir, recursive = TRUE))
dia <- file.path(dia_dir, "result.parquet")
annotation <- annotation_template(dia)
annotation$CONTROL <- ifelse(annotation$group == "A", "C", "T")
first <- run_dea(dia, "one", annotation, method = "limma", normalization = "robscale_lowcv")
second <- run_dea(dia, "two", annotation, method = "limma", normalization = "robscale_lowcv")
stopifnot(identical(first, second), identical(first, read_dea(dia, "one")))

book <- file.path(work, "contrasts.xlsx")
export_dea(path, "protein", book)
ref <- read_dea(path, "protein")
sheet <- readxl::read_xlsx(book)
stopifnot(identical(sheet$protein_Id, ref$protein_Id), isTRUE(all.equal(sheet$estimate, ref$estimate)))
for (case in c("protein", "nested", "software", "peptide")) {
  out <- file.path(work, paste0(case, ".h5ad"))
  export_dea(path, case, out)
  dataset <- exploreDE::new_explore_dataset(out)
  exploreDE::validate_explore_dataset(dataset)
  de <- dataset$de("B_vs_A")
  ref <- read_dea(path, case)
  stopifnot(nrow(de) == nrow(ref), nrow(dataset$samples()) == if (case == "software") 5L else 6L)
  if (case != "peptide") {
    rows <- match(ref$protein_Id, rownames(de))
    stopifnot(
      !anyNA(rows),
      isTRUE(all.equal(de$effect_log2fc[rows], ref$estimate)),
      isTRUE(all.equal(de$score_fdr[rows], ref$FDR))
    )
  }
}

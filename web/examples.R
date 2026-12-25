# Prepare the benchmark's APB inputs and metadata. Only these public datasets are packaged.
source("inspect.R")
benchmark <- "../../prolfquabenchmark"
config <- yaml::read_yaml(file.path(benchmark, "config/config.yaml"))
labels <- c(
  QExactive_MaxQuant = "Q Exactive",
  IonStar_MaxQuant = "IonStar",
  IonStar_MaxQuant_protein = "IonStar · proteins",
  IonStar_FragPipe_protein = "IonStar · FragPipe proteins",
  CPTAC_MaxQuant = "CPTAC study 6",
  SingleCell_DIANN = "Single cell",
  Astral_DIANN = "Astral · DIA-NN",
  Astral_Spectronaut = "Astral · Spectronaut",
  QExactive_FragPipe = "Q Exactive · FragPipe",
  QExactive_FragPipe_MBR = "Q Exactive · FragPipe MBR",
  diaPASEF_Spectronaut = "diaPASEF",
  Plasma_DIANN = "Plasma"
)
stopifnot(setequal(names(labels), names(config$datasets)))
dir.create("examples", showWarnings = FALSE)
stage <- function(id) {
  message("Preparing ", id)
  folder <- file.path("examples", id)
  dir.create(folder, showWarnings = FALSE)
  path <- file.path(benchmark, config$inputs_dir, id, "result.parquet")
  spec <- config$datasets[[id]]
  control <- if (spec$contrasts == "proteobench") "A" else "a"
  group_key <- spec$apb$factors[[1L]]
  target <- file.path(folder, "result.parquet")
  if (dir.exists(target)) {
    unlink(target, recursive = TRUE)
  }
  stopifnot(file.copy(path, folder, recursive = TRUE))
  info <- inspect(folder, labels[[id]], group_key, control)
  rows <- jsonlite::read_json(file.path(folder, "annotation.json"), simplifyVector = TRUE)
  stopifnot(control %in% rows$group, !anyNA(rows$group), all(nzchar(rows$group)))
  record <- regmatches(spec$input_file, regexpr("25164497|24418695", spec$input_file))
  source <- if (length(record)) {
    paste0("https://zenodo.org/records/", record)
  } else {
    paste0(
      "https://github.com/prolfqua/prolfquabenchmark/blob/8511ceb/config/config.yaml#L",
      match(paste0("  ", id, ":"), readLines(file.path(benchmark, "config/config.yaml")))
    )
  }
  software <- c(MaxQuant = "MaxQuant", DIANN = "DIA-NN", FragPipe = "FragPipe", Spectronaut = "Spectronaut")
  c(
    info,
    list(
      id = id,
      software = software[[strsplit(id, "_", fixed = TRUE)[[1L]][2L]]],
      source = source,
      groups = length(unique(rows$group))
    )
  )
}
examples <- lapply(names(labels), stage)
save_json(examples, "examples/index.json")

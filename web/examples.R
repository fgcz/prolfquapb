# Stage the benchmark's converted Zenodo inputs once. Workspaces always use copies.
source("inspect.R")
benchmark <- "../../prolfquabenchmark"
config <- yaml::read_yaml(file.path(benchmark, "config/config.yaml"))
dir.create("examples", showWarnings = FALSE)
stage <- function(id, label, record, control, group_key = NULL) {
  folder <- file.path("examples", id)
  dir.create(folder, showWarnings = FALSE)
  path <- file.path(benchmark, config$inputs_dir, id, "result.parquet")
  stopifnot(grepl(record, config$datasets[[id]]$input_file, fixed = TRUE))
  target <- file.path(folder, "result.parquet")
  if (dir.exists(target)) {
    unlink(target, recursive = TRUE)
  }
  stopifnot(file.copy(path, folder, recursive = TRUE))
  info <- inspect(folder, label, group_key, control)
  rows <- jsonlite::read_json(file.path(folder, "annotation.json"), simplifyVector = TRUE)
  stopifnot(control %in% rows$group)
  c(info, list(id = id, record = record, groups = length(unique(rows$group))))
}
examples <- list(
  stage("QExactive_MaxQuant", "Q Exactive", "24418695", "A"),
  stage("IonStar_MaxQuant", "IonStar", "25164497", "a", config$datasets$IonStar_MaxQuant$apb$factors[[1]])
)
save_json(examples, "examples/index.json")

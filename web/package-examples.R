# Build one independent, checksum-pinned download per example. This does not publish any data.
source("inspect.R")
source("server/examples.R")
args <- commandArgs(TRUE)
if (length(args) != 2L || !grepl("^https://", args[1L])) {
  stop("Usage: Rscript package-examples.R https://host/path output-directory")
}
out <- args[2L]
dir.create(out, recursive = TRUE, showWarnings = FALSE)
index <- jsonlite::read_json("examples/index.json")
pack <- function(entry) {
  id <- entry$id
  message("Packaging ", id)
  file <- file.path(out, paste0(id, ".zip"))
  files <- c("info.json", "annotation.json", "sample-qc.json", "result.parquet")
  zip::zip(file, files, root = file.path("examples", id), mode = "mirror", compression_level = 1)
  entry$archive <- list(
    url = paste0(sub("/$", "", args[1L]), "/", basename(file)),
    bytes = file.size(file),
    sha256 = file_digest(file)
  )
  entry
}
save_json(lapply(index, pack), file.path(out, "index.json"))

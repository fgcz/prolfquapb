# A preview never writes to the APB directory or to the analysis list.
suppressPackageStartupMessages(library(prolfquapb))
source("inspect.R")
source("server/normalization.R")
root <- commandArgs(TRUE)[1]
folder <- file.path(root, "preview")
request <- jsonlite::read_json(file.path(folder, "request.json"), simplifyVector = TRUE)
preview <- normalization_preview(root, request)
save_json(list(preview = preview), file.path(folder, "summary.json"))

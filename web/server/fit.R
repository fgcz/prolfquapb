# Each fit runs in its own R process with the submitted annotation and settings.
suppressPackageStartupMessages(library(prolfquapb))
source("inspect.R")
source("server/analysis.R")

args <- commandArgs(TRUE)
root <- args[1]
name <- args[2]
path <- file.path(root, "result.parquet")
job <- file.path(root, "jobs", name)

request <- jsonlite::read_json(file.path(job, "request.json"))
samples <- do.call(rbind, lapply(request$samples, as.data.frame, stringsAsFactors = FALSE))
labels <- vapply(request$contrasts, function(x) x$name, "")
expressions <- vapply(request$contrasts, function(x) x$expression, "")
samples$CONTROL <- NULL
samples <- samples[seq_len(max(nrow(samples), length(labels))), , drop = FALSE]
samples$ContrastName <- labels[seq_len(nrow(samples))]
samples$Contrast <- expressions[seq_len(nrow(samples))]
data <- do.call(run_dea, c(list(path = path, name = name, annotation = samples), request$settings))
result <- apbCatalogR::read_parsed_levels(path)
save_json(index_contrasts(data, job, result), file.path(job, "summary.json"))

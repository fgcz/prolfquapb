suppressPackageStartupMessages({
  library(prolfquapb)
  library(plumber2)
})
source("inspect.R")
source("server/analysis.R")
source("server/archive.R")
source("server/validation.R")
source("server/store.R")
source("server/examples.R")
source("server/http.R")

args <- commandArgs(TRUE)
base <- if (length(args)) args[1] else "workspaces"
if (!dir.exists(base)) {
  dir.create(base, mode = "0700")
}
port <- as.integer(Sys.getenv("PORT", "8771"))
app <- make_api(normalizePath(base, mustWork = TRUE), port)
api_run(app, showcase = FALSE, block = TRUE)

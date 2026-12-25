# The HTTP process never loads R. Each invocation reads its own immutable job inputs.
suppressPackageStartupMessages(library(prolfquapb))
source("inspect.R")
args <- commandArgs(TRUE)
action <- args[1]
root <- args[2]
path <- file.path(root, "result.parquet")
name <- args[3]
job <- file.path(root, "jobs", name)

index_contrasts <- function(data, folder, result) {
  data <- prolfquapb:::.annotate_proteins(data, result)
  arrow::write_parquet(data, file.path(folder, "contrasts.parquet"))
  list(rows = nrow(data), hits = sum(data$significant))
}

restore <- function(dir, result) {
  name <- basename(dir)
  if (!grepl("^[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}$", name)) {
    stop("Invalid analysis name")
  }
  folder <- file.path(root, "jobs", name)
  dir.create(folder)
  settings <- yaml::read_yaml(file.path(dir, "settings.yaml"), eval.expr = FALSE)
  if (is.character(settings$method)) {
    settings$method <- list(name = settings$method)
  }
  if (!settings$level %in% c("peptide", "protein")) {
    stop("Invalid saved level")
  }
  runs <- rownames(result$levels[[1]]$obs)
  design <- read_apb_annotation(file.path(dir, "annotation.tsv"), runs)
  samples <- design$samples
  if (is.null(samples$subject)) {
    samples$subject <- ""
  }
  samples$CONTROL <- ""
  samples[is.na(samples)] <- ""
  contrasts <- unname(Map(
    function(id, expr) list(name = id, expression = expr),
    names(design$contrasts),
    design$contrasts
  ))
  request <- list(settings = settings, samples = samples, contrasts = contrasts)
  save_json(request, file.path(folder, "request.json"))
  stats <- prolfquapb:::.saved_contrasts(result$levels[[settings$level]], name)
  summary <- index_contrasts(stats, folder, result)
  state <- c(list(name = name, state = "done", settings = settings), summary)
  save_json(state, file.path(folder, "state.json"))
}

if (action == "methods") {
  methods <- prolfqua::list_facades()
  save_json(
    lapply(names(methods), function(id) {
      list(name = id, needs = methods[[id]]$needs, schema = prolfqua::facade_schema(id))
    }),
    root
  )
} else if (action == "inspect") {
  result <- apbCatalogR::read_parsed_levels(path)
  inspect(root, name, result = result)
  for (dir in list.dirs(file.path(path, "prolfquapb"), recursive = FALSE)) {
    restore(dir, result)
  }
} else if (action == "fit") {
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
} else if (action == "remove") {
  folder <- file.path(path, "prolfquapb", name)
  if (dir.exists(folder)) {
    request <- jsonlite::read_json(file.path(job, "request.json"))
    level <- request$settings$level
    values <- request$settings$values
    output <- apbCatalogR::read_parsed_levels(path)$levels[[level]]
    keys <- names(output$varm)
    prefix <- paste0(name, "_contrast_")
    contrasts <- keys[startsWith(keys, prefix) & grepl("^[0-9]+$", substring(keys, nchar(prefix) + 1L))]
    drop <- list()
    drop[[values]] <- list(layers = paste0(name, "_normalized"))
    if (level != values) {
      drop[[level]] <- list(layers = paste0(name, "_aggregated"))
    }
    drop[[level]]$varm <- contrasts
    apbCatalogR::remove_parquet_tables(path, drop)
    unlink(folder, recursive = TRUE)
  }
} else if (action == "compare") {
  comp <- compare_deas(path, args[-(1:3)])
  tables <- list(aligned = comp$aligned(), coverage = comp$coverage(), conflicts = comp$conflicts())
  if (tools::file_ext(name) == "xlsx") {
    writexl::write_xlsx(tables, name)
  } else {
    save_json(tables, name)
  }
} else if (action == "export") {
  export_dea(path, name, args[4])
} else if (action == "annotation") {
  a <- switch(
    tools::file_ext(name),
    tsv = utils::read.delim(name, colClasses = "character", check.names = FALSE, na.strings = ""),
    csv = utils::read.csv(name, colClasses = "character", check.names = FALSE, na.strings = ""),
    xlsx = readxl::read_xlsx(name, col_types = "text")
  )
  if (!"file" %in% names(a)) {
    stop("Include a file column in the annotation.")
  }
  a[is.na(a)] <- ""
  save_json(a, args[4])
} else {
  stop("Unknown worker operation")
}

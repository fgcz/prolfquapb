token <- function() paste(as.character(openssl::rand_bytes(24)), collapse = "")

write_state <- function(path, value) {
  tmp <- tempfile(tmpdir = dirname(path))
  on.exit(unlink(tmp))
  save_json(value, tmp)
  if (!file.rename(tmp, path)) stop("Could not save workspace state.")
}

job_states <- function(root) {
  jobs <- list.dirs(file.path(root, "jobs"), recursive = FALSE)
  lapply(file.path(jobs, "state.json"), jsonlite::read_json)
}

describe <- function(root) {
  c(jsonlite::read_json(file.path(root, "info.json")), list(id = basename(root), jobs = job_states(root)))
}

workspace_ids <- function(base) {
  list.files(base, pattern = "^[a-f0-9]{48}$")
}

expired <- function(path) {
  as.numeric(difftime(Sys.time(), file.mtime(path), units = "days")) >= 30
}

sweep_workspaces <- function(base, busy) {
  for (id in workspace_ids(base)) {
    root <- file.path(base, id)
    if (!busy(root) && expired(root)) unlink(root, recursive = TRUE)
  }
}

# One R subprocess fits at a time. Queued jobs refer to immutable inputs on disk.
fit_queue <- function(base) {
  jobs <- list()
  process <- NULL
  busy <- function(root) any(vapply(jobs, function(job) identical(job$root, root), logical(1)))

  for (id in workspace_ids(base)) {
    root <- file.path(base, id)
    for (job in job_states(root)) {
      if (job$state %in% c("running", "queued")) {
        job$state <- "failed"
        job$error <- "The server stopped during the analysis."
        write_state(file.path(root, "jobs", job$name, "state.json"), job)
      }
    }
  }

  advance <- function() {
    current <- jobs[[1L]]
    folder <- current$folder
    state <- file.path(folder, "state.json")
    job <- jsonlite::read_json(state)
    log <- file.path(folder, "worker.log")
    if (is.null(process)) {
      job$state <- "running"
      write_state(state, job)
      process <<- processx::process$new(
        file.path(R.home("bin"), "Rscript"),
        c("--vanilla", current$script, current$root, job$name),
        stdout = log,
        stderr = "2>&1",
        supervise = TRUE
      )
    }
    if (process$is_alive()) {
      later::later(advance, 0.25)
      return(invisible(NULL))
    }
    if (process$get_exit_status() == 0L) {
      job$state <- "done"
      job <- c(job, jsonlite::read_json(file.path(folder, "summary.json")))
    } else {
      job$state <- "failed"
      lines <- grep("^Error", readLines(log, warn = FALSE), value = TRUE)
      job$error <- if (length(lines)) lines[1] else "The R process failed."
    }
    write_state(state, job)
    process <<- NULL
    jobs[[1L]] <<- NULL
    if (length(jobs)) later::later(advance, 0)
  }

  submit <- function(root, name, input, preview = FALSE) {
    folder <- if (preview) file.path(root, "preview") else file.path(root, "jobs", name)
    if (preview) {
      unlink(folder, recursive = TRUE)
    }
    if (!dir.create(folder, showWarnings = FALSE)) {
      fail(409L, "Analysis name already used.")
    }
    job <- list(name = name, settings = input$settings, state = "queued")
    save_json(input, file.path(folder, "request.json"))
    write_state(file.path(folder, "state.json"), job)
    script <- if (preview) "server/preview.R" else "server/fit.R"
    jobs[[length(jobs) + 1L]] <<- list(root = root, folder = folder, script = script)
    if (length(jobs) == 1L) {
      later::later(advance, 0)
    }
    job
  }

  sweep <- function() {
    sweep_workspaces(base, busy)
    later::later(sweep, 3600)
  }
  sweep()
  list(busy = busy, submit = submit)
}

create_workspace <- function(base, example, request) {
  id <- token()
  temp <- file.path(base, paste0(".", id))
  root <- file.path(base, id)
  if (!dir.create(temp, mode = "0700")) {
    stop("Cannot create workspace.")
  }
  on.exit(unlink(temp, recursive = TRUE))
  dir.create(file.path(temp, "jobs"))
  if (!is.null(example)) {
    index <- jsonlite::read_json("examples/index.json")
    if (length(example) != 1L || !example %in% vapply(index, function(x) x$id, "")) {
      stop("Unknown example.")
    }
    files <- list.files(file.path("examples", example), full.names = TRUE)
    if (!all(file.copy(files, temp, recursive = TRUE))) stop("Cannot copy example.")
  } else {
    archive <- file.path(temp, "upload.zip")
    writeBin(request$body_raw, archive)
    unpack(temp)
    unlink(archive)
    path <- file.path(temp, "result.parquet")
    result <- apbCatalogR::read_parsed_levels(path)
    inspect(temp, "Uploaded result", result = result)
    for (dir in list.dirs(file.path(path, "prolfquapb"), recursive = FALSE)) {
      restore(dir, result, temp)
    }
  }
  if (!file.copy(file.path(temp, "annotation.json"), file.path(temp, "original.json"))) {
    stop("Cannot save annotation.")
  }
  if (!file.rename(temp, root)) {
    stop("Cannot save workspace.")
  }
  describe(root)
}

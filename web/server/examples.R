# Only the operator's read-only catalogue can supply a URL or a checksum.
example_entry <- function(id) {
  index <- jsonlite::read_json("examples/index.json")
  if (length(id) != 1L || !valid_name(id)) {
    stop("Unknown example.")
  }
  i <- match(id, vapply(index, function(item) item$id, ""))
  if (is.na(i)) {
    stop("Unknown example.")
  }
  index[[i]]
}

example_path <- function(entry, base) {
  if (is.null(entry$archive)) {
    return(file.path("examples", entry$id))
  }
  file.path(base, ".benchmarks", entry$archive$sha256)
}

file_digest <- function(path) {
  input <- file(path, "rb")
  on.exit(close(input))
  paste(as.character(openssl::sha256(input)), collapse = "")
}

cache_example <- function(archive, entry, base) {
  if (!identical(file_digest(archive), entry$archive$sha256)) {
    stop("The benchmark download failed its checksum check.")
  }
  target <- example_path(entry, base)
  temp <- tempfile(tmpdir = dirname(target))
  dir.create(temp, recursive = TRUE, mode = "0700")
  on.exit(unlink(temp, recursive = TRUE))
  zip::unzip(archive, exdir = temp)
  files <- c("info.json", "annotation.json", "sample-qc.json", "result.parquet/manifest.json")
  if (!all(file.exists(file.path(temp, files))) || !file.rename(temp, target)) {
    stop("Could not cache the benchmark.")
  }
}

# One shared transfer per dataset. Only the copy in a workspace is ever edited.
example_downloads <- function(base) {
  jobs <- new.env(parent = emptyenv())
  finish <- function(entry, path, process) {
    if (process$is_alive()) {
      later::later(function() finish(entry, path, process), 0.3)
      return(invisible(NULL))
    }
    on.exit(unlink(path))
    jobs[[entry$id]] <- tryCatch(
      {
        if (process$get_exit_status() != 0L) {
          stop("Could not download the benchmark. Try again.")
        }
        cache_example(path, entry, base)
        NULL
      },
      error = function(e) list(error = conditionMessage(e))
    )
  }
  function(id, start) {
    entry <- example_entry(id)
    target <- example_path(entry, base)
    if (dir.exists(target)) {
      return(list(state = "ready"))
    }
    spec <- entry$archive
    if (is.null(spec)) {
      stop("Benchmark files are missing.")
    }
    job <- jobs[[id]]
    if (start && is.null(job$path)) {
      dir.create(dirname(target), showWarnings = FALSE, mode = "0700")
      path <- paste0(target, ".part")
      unlink(path)
      process <- processx::process$new(
        "curl",
        c(
          "--proto",
          "=https",
          "--fail",
          "--location",
          "--silent",
          "--max-time",
          "600",
          "--max-filesize",
          as.character(spec$bytes),
          "--output",
          path,
          spec$url
        ),
        supervise = TRUE
      )
      jobs[[id]] <- job <- list(path = path)
      later::later(function() finish(entry, path, process), 0.3)
    }
    if (!is.null(job$error)) {
      stop(job$error)
    }
    if (is.null(job)) {
      stop("Start the benchmark download again.")
    }
    bytes <- if (file.exists(job$path)) file.size(job$path) else 0
    list(state = if (bytes == spec$bytes) "verifying" else "downloading", bytes = bytes, total = spec$bytes)
  }
}

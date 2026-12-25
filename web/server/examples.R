# Keep only inputs that the installed catalogue can map to the LFQ hierarchy.
studio_coverage <- function() {
  keys <- rbind(apbCatalogR::rule_coverage("apb_alpha"), apbCatalogR::rule_coverage("abundance_alpha"))
  keys[keys$level == "peptidoform_ion" & !is.na(keys$name), ]
}

compatible_ions <- function(rule, coverage, inference = NULL) {
  match <- coverage$software == rule$software & coverage$software_version_pattern == rule$pattern
  keys <- coverage$key[match & coverage$name %in% unlist(rule$fields)]
  assigned <- if (is.null(inference)) {
    "protein_assignment" %in% keys
  } else {
    inference$assigned > 0 && inference$inferred_groups > 0
  }
  assigned &&
    all(c("peptide", "peptidoform_ion", "decoy", "contaminant") %in% keys) &&
    any(c("intensity", "intensity_norm_settings") %in% keys)
}

example_index <- function() {
  index <- jsonlite::read_json("examples/index.json")
  if (!dir.exists("proteobench")) {
    return(index)
  }
  metadata <- processx::run("python3", "server/studio.py")$stdout
  entries <- jsonlite::parse_json(metadata)
  count <- length(entries)
  coverage <- studio_coverage()
  entries <- Filter(function(x) compatible_ions(x$rule, coverage, x$inference), entries)
  message("Offering ", length(entries), " of ", count, " Studio results")
  c(
    index,
    lapply(entries, function(x) {
      x$rule <- NULL
      x
    })
  )
}

example_entry <- function(index, id) {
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
  if (is.null(entry$studio)) {
    return(file.path("examples", entry$id))
  }
  revision <- basename(dirname(entry$studio))
  if (!is.null(entry$inference)) {
    revision <- paste0(revision, "_inference_v1")
  }
  file.path(base, ".benchmarks", revision)
}

# One conversion at a time. Visitors opening the same result share the work.
example_queue <- function(base, index) {
  queue <- list()
  process <- NULL
  advance <- function() {
    entry <- queue[[1L]]
    target <- example_path(entry, base)
    temp <- paste0(target, ".part")
    if (is.null(process)) {
      unlink(temp, recursive = TRUE)
      dir.create(temp, recursive = TRUE, mode = "0700")
      process <<- processx::process$new(
        file.path(R.home("bin"), "Rscript"),
        c("--vanilla", "server/prepare.R", entry$studio, temp, entry$label),
        supervise = TRUE
      )
    }
    if (process$is_alive()) {
      later::later(advance, 0.3)
      return(invisible(NULL))
    }
    if (process$get_exit_status() != 0L || !file.rename(temp, target)) {
      unlink(temp, recursive = TRUE)
    }
    process <<- NULL
    queue <<- queue[-1L]
    if (length(queue)) later::later(advance, 0)
  }
  function(id, start) {
    entry <- example_entry(index, id)
    target <- example_path(entry, base)
    if (dir.exists(target)) {
      return(list(state = "ready"))
    }
    if (is.null(entry$studio)) {
      stop("Benchmark files are missing.")
    }
    ids <- vapply(queue, function(x) x$id, "")
    if (!id %in% ids) {
      if (!start) {
        stop("Could not prepare the benchmark. Try again.")
      }
      queue[[length(queue) + 1L]] <<- entry
      if (length(queue) == 1L) later::later(advance, 0)
    }
    if (queue[[1L]]$id != id) {
      return(list(state = "queued"))
    }
    converted <- file.exists(file.path(paste0(target, ".part"), "annotation.json"))
    list(state = if (converted) "inspecting" else "converting")
  }
}

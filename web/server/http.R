fail <- function(status, message) {
  stop(structure(list(message = message, call = NULL, status = status), class = c("http_error", "error", "condition")))
}

reply <- function(response, value, status = 200L) {
  response$status <- status
  response$type <- "application/json"
  response$body <- as.character(jsonlite::toJSON(value, auto_unbox = TRUE, digits = NA, null = "null", na = "null"))
}

send_file <- function(response, path, name = NULL) {
  if (!file.exists(path)) {
    fail(404L, "File not found.")
  }
  if (is.null(name)) {
    response$file <- path
  } else {
    response$attach(path, filename = name)
  }
}

download <- function(request, response, root, name, generate) {
  id <- token()
  folder <- file.path(tempdir(), basename(root), id)
  dir.create(folder, recursive = TRUE, mode = "0700")
  path <- file.path(folder, name)
  # The UI first awaits preparation, then lets the browser stream the file.
  on.exit(later::later(function() unlink(folder, recursive = TRUE), 60))
  generate(path)
  if (identical(request$query$prepare, "1")) {
    reply(response, list(id = id))
  } else {
    send_file(response, path, name)
  }
}

small_body <- function(request) {
  bytes <- request$body_raw
  if (length(bytes) > 4e6) {
    fail(413L, "Request exceeds 4 MB.")
  }
  bytes
}

parse_body <- function(request) jsonlite::parse_json(rawToChar(small_body(request)))

import_annotation <- function(request, ext) {
  if (!ext %in% c("tsv", "csv", "xlsx")) {
    fail(422L, "Expected a CSV, TSV or XLSX annotation.")
  }
  path <- tempfile(fileext = paste0(".", ext))
  on.exit(unlink(path))
  writeBin(small_body(request), path)
  rows <- prolfquapb:::.read_table(path)
  if (!"file" %in% names(rows)) {
    stop("Include a file column in the annotation.")
  }
  rows[is.na(rows)] <- ""
  rows
}

analysis_file <- function(request, response, root, name, field) {
  folder <- file.path(root, "jobs", name)
  path <- file.path(root, "result.parquet")
  if (field == "contrasts") {
    send_file(response, file.path(folder, "contrasts.parquet"))
  } else if (field == "request") {
    send_file(response, file.path(folder, "request.json"))
  } else if (field %in% c("settings.yaml", "annotation.tsv", "record.json")) {
    send_file(response, file.path(path, "prolfquapb", name, field), paste0(name, "-", field))
  } else if (field %in% c("xlsx", "h5ad")) {
    download(request, response, root, paste0(name, ".", field), function(out) export_dea(path, name, out))
  } else {
    fail(404L, "File not found.")
  }
}

make_api <- function(base, port) {
  queue <- fit_queue(base)
  methods <- method_catalog()
  app <- api(
    doc_type = NULL,
    host = Sys.getenv("PROLFQUAPB_HOST", "127.0.0.1"),
    port = port,
    max_request_size = size_limit
  )
  api_statics(app, "/prolfqua/assets", "dist/assets")
  route <- function(verb, path, handler, idle = FALSE) {
    force(handler)
    force(idle)
    serve <- function(request, response, query, body, server, client_id, ...) {
      response$set_header("Cache-Control", "no-store")
      response$set_header("Referrer-Policy", "no-referrer")
      response$set_header("X-Content-Type-Options", "nosniff")
      tryCatch(
        {
          origin <- request$get_header("Origin")
          host <- request$get_header("Host")
          if (length(origin) && !origin %in% paste0(c("http://", "https://"), host)) {
            fail(403L, "Use the application on the same host.")
          }
          params <- list(...)
          root <- NULL
          if (!is.null(params$id)) {
            if (!grepl("^[a-f0-9]{48}$", params$id)) {
              fail(404L, "Workspace not found.")
            }
            root <- file.path(base, params$id)
            if (!dir.exists(root) || expired(root)) {
              fail(404L, "Workspace not found.")
            }
            if (!is.null(params$name) && !valid_name(params$name)) {
              fail(422L, "Invalid analysis name.")
            }
            if (idle && queue$busy(root)) {
              fail(409L, "Wait for the analysis to finish.")
            }
            Sys.setFileTime(root, Sys.time())
          }
          handler(request, response, root, params)
        },
        error = function(e) {
          status <- if (inherits(e, "http_error")) e$status else 422L
          reply(response, list(error = conditionMessage(e)), status)
        }
      )
      NULL
    }
    verb(app, paste0("/prolfqua", path), serve, serializers = NULL, parsers = NULL)
  }

  route(api_get, "", function(req, res, ...) send_file(res, "dist/index.html"))
  index <- example_index()
  catalogue <- lapply(index, function(entry) {
    entry$studio <- !is.null(entry$studio)
    entry
  })
  route(api_get, "/api/examples", function(req, res, ...) reply(res, catalogue))
  examples <- example_queue(base, index)
  route(api_post, "/api/examples/<name>", function(req, res, root, params) {
    reply(res, examples(params$name, TRUE))
  })
  route(api_get, "/api/examples/<name>", function(req, res, root, params) {
    reply(res, examples(params$name, FALSE))
  })
  route(api_get, "/api/methods", function(req, res, ...) reply(res, unname(methods)))
  route(api_post, "/api/workspaces", function(req, res, ...) {
    reply(res, create_workspace(base, req$query$example, req, index), 201L)
  })

  workspace <- function(verb, suffix, handler, idle = FALSE) {
    route(verb, paste0("/api/workspaces/<id>", suffix), handler, idle)
  }
  workspace(api_get, "", function(req, res, root, ...) reply(res, describe(root)))
  workspace(
    api_delete,
    "",
    function(req, res, root, ...) {
      unlink(root, recursive = TRUE)
      reply(res, list(deleted = TRUE))
    },
    idle = TRUE
  )
  workspace(api_get, "/plots/qc", function(req, res, root, ...) {
    path <- file.path(root, "sample-qc.json")
    if (!file.exists(path)) {
      result <- apbCatalogR::read_parsed_levels(file.path(root, "result.parquet"))
      samples <- jsonlite::read_json(file.path(root, "original.json"), simplifyVector = TRUE)
      write_state(path, overview(result, samples$file))
    }
    send_file(res, path)
  })
  workspace(api_post, "/plots/missingness", function(req, res, root, ...) {
    samples <- jsonlite::read_json(file.path(root, "original.json"), simplifyVector = TRUE)
    groups <- jsonlite::parse_json(rawToChar(small_body(req)), simplifyVector = TRUE)
    if (
      !is.integer(groups) ||
        length(groups) != nrow(samples) ||
        anyNA(groups) ||
        !identical(sort(unique(groups)), seq_len(length(unique(groups))))
    ) {
      fail(422L, "Supply one group index per original run, numbered from 1.")
    }
    result <- apbCatalogR::read_parsed_levels(file.path(root, "result.parquet"))
    raw <- overview_intensities(result, samples$file, overview_level(result))
    reply(res, missing_by_group(raw, groups))
  })
  workspace(
    api_post,
    "/plots/normalization",
    function(req, res, root, ...) {
      input <- validate_preview(parse_body(req), root)
      reply(res, queue$submit(root, token(), input, preview = TRUE), 202L)
    },
    idle = TRUE
  )
  workspace(api_get, "/plots/normalization/<name>", function(req, res, root, params) {
    path <- file.path(root, "preview", "state.json")
    if (!file.exists(path) || jsonlite::read_json(path)$name != params$name) {
      fail(409L, "A newer preview has replaced this one.")
    }
    send_file(res, path)
  })
  workspace(api_get, "/annotation", function(req, res, root, ...) send_file(res, file.path(root, "annotation.json")))
  workspace(api_get, "/annotation/original", function(req, res, root, ...) {
    send_file(res, file.path(root, "original.json"))
  })
  workspace(api_put, "/annotation", function(req, res, root, ...) {
    rows <- parse_body(req)
    validate_samples(Filter(function(row) !is.null(row$file) && nzchar(row$file), rows), root)
    write_state(file.path(root, "annotation.json"), rows)
    reply(res, rows)
  })
  workspace(api_post, "/annotation/<ext>", function(req, res, root, params) {
    reply(res, import_annotation(req, params$ext))
  })
  workspace(
    api_put,
    "/dea/<name>",
    function(req, res, root, params) {
      input <- validate_fit(parse_body(req), root, methods)
      reply(res, queue$submit(root, params$name, input), 202L)
    },
    idle = TRUE
  )
  workspace(
    api_delete,
    "/dea/<name>",
    function(req, res, root, params) {
      remove_analysis(root, params$name)
      reply(res, list(deleted = TRUE))
    },
    idle = TRUE
  )
  workspace(api_get, "/dea/<name>/<field>", function(req, res, root, params) {
    analysis_file(req, res, root, params$name, params$field)
  })
  workspace(api_get, "/downloads/<name>", function(req, res, root, params) {
    if (!grepl("^[a-f0-9]{48}$", params$name)) {
      fail(404L, "File not found.")
    }
    paths <- list.files(file.path(tempdir(), basename(root), params$name), full.names = TRUE)
    if (length(paths) != 1L) {
      fail(404L, "Download expired.")
    }
    send_file(res, paths, basename(paths))
  })
  workspace(api_get, "/comparison", function(req, res, root, ...) {
    reply(res, comparison(root, req$query$dea))
  })
  workspace(api_get, "/comparison/xlsx", function(req, res, root, ...) {
    download(req, res, root, "comparison.xlsx", function(out) writexl::write_xlsx(comparison(root, req$query$dea), out))
  })
  workspace(
    api_get,
    "/download",
    function(req, res, root, ...) {
      download(req, res, root, "result.parquet.zip", function(out) {
        zip::zip(out, "result.parquet", root = root, mode = "mirror", compression_level = 1)
      })
    },
    idle = TRUE
  )
  # Unmatched methods and paths bypass serve(). Keep API errors in JSON, without echoing private URLs.
  app$on("request", function(request, ...) {
    response <- request$respond()
    if (startsWith(request$path, "/prolfqua/api/") && response$status == 404L && identical(response$body, "")) {
      message <- paste0("No matching API route. The server received ", toupper(request$method), ".")
      response$set_header("Cache-Control", "no-store")
      reply(response, list(error = message), 404L)
    }
    NULL
  })
  app
}

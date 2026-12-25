valid_name <- function(x) {
  is.character(x) && length(x) == 1L && grepl("^[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}$", x)
}

validate_samples <- function(rows, root) {
  runs <- vapply(jsonlite::read_json(file.path(root, "original.json")), function(row) row$file, "")
  ids <- vapply(rows, function(row) row$file, "")
  if (!length(ids) || anyDuplicated(ids) || !all(ids %in% runs)) {
    stop("Each included file must match one APB run exactly.")
  }
  for (row in rows) {
    if (
      !all(nzchar(names(row))) ||
        !all(vapply(row, is.character, logical(1))) ||
        any(lengths(row) != 1L) ||
        any(grepl("[\r\n\t]", c(names(row), unlist(row))))
    ) {
      stop("Invalid annotation cell.")
    }
  }
}

validate_contrasts <- function(contrasts) {
  ids <- vapply(contrasts, function(item) item$name, "")
  if (!length(ids) || anyDuplicated(ids) || !all(vapply(ids, valid_name, logical(1)))) {
    stop("Add contrasts with unique names.")
  }
  # A submitted expression can refer to groups or earlier contrasts. Never execute R calls.
  arithmetic <- function(node) {
    if (is.name(node) || is.numeric(node)) {
      return(TRUE)
    }
    is.call(node) &&
      is.name(node[[1L]]) &&
      as.character(node[[1L]]) %in% c("(", "+", "-", "*", "/") &&
      all(vapply(as.list(node)[-1L], arithmetic, logical(1)))
  }
  for (item in contrasts) {
    expr <- item$expression
    if (
      !is.character(expr) ||
        length(expr) != 1L ||
        !grepl("^[A-Za-z0-9_ .()+*/-]+$", expr) ||
        !arithmetic(str2lang(expr))
    ) {
      stop("Use group names and arithmetic in a contrast.")
    }
  }
}

normalizations <- c("vsn", "robscale", "robscale_lowcv", "log2")

validate_preview <- function(input, root) {
  validate_samples(input$samples, root)
  groups <- vapply(input$samples, function(row) row$group, "")
  if (any(!nzchar(trimws(groups))) || length(unique(groups)) < 2L) {
    stop("Assign at least two groups in Overview.")
  }
  if (
    anyDuplicated(names(input)) ||
      !setequal(names(input), c("samples", "values", "normalization", "calibration")) ||
      !is.character(input$values) ||
      length(input$values) != 1L ||
      !input$values %in% c("protein", "peptide") ||
      !is.character(input$normalization) ||
      length(input$normalization) != 1L ||
      !input$normalization %in% normalizations ||
      !(isTRUE(input$calibration) || isFALSE(input$calibration))
  ) {
    stop("Unknown normalization setting.")
  }
  if (input$calibration && any(table(groups) < 2L)) {
    stop("Null splits require two runs in each group.")
  }
  input
}

validate_fit <- function(input, root, methods) {
  validate_samples(input$samples, root)
  groups <- trimws(vapply(input$samples, function(row) row$group, ""))
  if (any(!nzchar(groups)) || length(unique(groups)) < 2L) {
    stop("Assign every included run to a group.")
  }
  validate_contrasts(input$contrasts)
  settings <- input$settings
  if (
    !setequal(names(settings), c("level", "values", "normalization", "method")) ||
      anyDuplicated(names(settings)) ||
      !settings$level %in% c("peptide", "protein") ||
      !settings$values %in% c("peptide", "protein") ||
      !settings$normalization %in% normalizations
  ) {
    stop("Unknown analysis setting.")
  }
  method <- settings$method
  entry <- methods[[method$name]]
  if (is.null(entry)) {
    stop("Unknown method.")
  }
  if (entry$needs == "nested" && (settings$level != "protein" || settings$values != "peptide")) {
    stop("Nested models need peptide values and protein output.")
  }
  if (settings$level == "peptide" && settings$values != "peptide") {
    stop("Peptide analysis requires peptide values.")
  }
  schema <- jsonlite::toJSON(entry$schema, auto_unbox = TRUE, null = "null")
  options <- jsonlite::toJSON(method, auto_unbox = TRUE, null = "null")
  if (!jsonvalidate::json_validate(options, schema, engine = "ajv")) {
    stop("Invalid method settings.")
  }
  input[c("samples", "contrasts", "settings")]
}

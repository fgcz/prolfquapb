#' Start a sample annotation from an APB result
#'
#' @param result An APB path or a parsed result from [apbCatalogR::read_parsed_levels()].
#' @return One row per run. Missing or ambiguous groups and subjects are blank, as are control assignments.
#' @export
annotation_template <- function(result) {
  if (is.character(result)) {
    result <- apbCatalogR::read_parsed_levels(result)
  }
  files <- rownames(result$levels[[1L]]$obs)
  table <- data.frame(
    file = files,
    name = files,
    group = NA_character_,
    subject = NA_character_,
    CONTROL = NA_character_
  )
  if ("obs_annotation_alpha" %in% apbCatalogR::DataCatalog$answering_sets(result)) {
    obs <- apbCatalogR::DataCatalog$new(result, "obs_annotation_alpha")$levels[[1L]]$obs
    for (key in intersect(c("group", "subject"), obs$keys())) {
      fields <- obs$get_all(key)
      if (ncol(fields) == 1L) {
        table[[key]] <- as.character(fields[[1L]])
      }
    }
  }
  table
}

#' Read the samples and contrasts of an APB analysis
#'
#' Omit a run to exclude it. Mark controls with `C` and other groups with `T` in
#' `CONTROL`, or supply `ContrastName` and `Contrast`. Each control is compared
#' to every other group. Custom expressions use the prefix `G_` on group names
#' and may refer to earlier contrasts. Extra contrasts can occupy rows without a file.
#'
#' @param annotation A data frame or a CSV, TSV or XLSX file.
#' @param files Run names of the APB result, matched exactly to `file`.
#' @return A list with the included `samples` and a named character vector of `contrasts`.
#' @export
#' @examples
#' files <- c("run1", "run2")
#' design <- data.frame(file = files, group = c("A", "B"), CONTROL = c("C", "T"))
#' read_apb_annotation(design, files)
read_apb_annotation <- function(annotation, files) {
  if (is.character(annotation)) {
    annotation <- .read_table(annotation)
  }
  table <- data.frame(lapply(annotation, as.character), check.names = FALSE)
  missing <- setdiff(c("file", "group"), names(table))
  if (length(missing)) {
    stop("Missing annotation columns: ", toString(missing))
  }
  custom <- any(c("ContrastName", "Contrast") %in% names(table))
  included <- !.blank(table$file)
  if (any(!included & !.blank(table$group)) || (!custom && any(!included))) {
    stop("Each sample needs a file")
  }
  samples <- table[included, setdiff(names(table), c("CONTROL", "ContrastName", "Contrast")), drop = FALSE]
  rownames(samples) <- NULL
  samples <- .check_samples(samples, files)
  groups <- .group_labels(samples$group)
  contrasts <- if (custom) {
    .explicit_contrasts(table)
  } else {
    .control_contrasts(groups, table$CONTROL)
  }
  list(samples = samples, contrasts = contrasts)
}

.read_table <- function(path) {
  switch(
    tolower(tools::file_ext(path)),
    csv = utils::read.csv(path, colClasses = "character", check.names = FALSE, na.strings = ""),
    tsv = utils::read.delim(path, colClasses = "character", check.names = FALSE, na.strings = ""),
    xlsx = readxl::read_xlsx(path, col_types = "text"),
    stop("Expected a CSV, TSV or XLSX annotation")
  )
}

.blank <- function(x) is.na(x) | !nzchar(trimws(x))

.check_samples <- function(samples, files) {
  if (anyDuplicated(samples$file)) {
    stop("Annotation has duplicate file names")
  }
  unknown <- setdiff(samples$file, files)
  if (length(unknown)) {
    stop("Annotation has unknown files: ", toString(unknown))
  }
  if (any(.blank(samples$group)) || length(unique(samples$group)) < 2L) {
    stop("Every sample needs a group and at least two groups are required")
  }
  if (!"name" %in% names(samples)) {
    samples$name <- samples$file
  }
  blank <- .blank(samples$name)
  samples$name[blank] <- samples$file[blank]
  if (anyDuplicated(samples$name)) {
    stop("Annotation has duplicate sample names")
  }
  samples
}

# Match prolfquapp's group symbols while keeping the original labels in the sample table.
.group_labels <- function(x) {
  labels <- gsub("[^[:alnum:]_.]", "_", gsub("[[:space:]]", "", x))
  if (length(unique(labels)) != length(unique(x))) {
    stop("Different groups produce the same contrast symbol")
  }
  labels
}

.control_contrasts <- function(groups, control) {
  if (is.null(control)) {
    stop("Supply CONTROL or both ContrastName and Contrast")
  }
  assignments <- unique(data.frame(group = groups, control = control))
  if (anyDuplicated(assignments$group) || !all(control %in% c("C", "T")) || !"C" %in% control) {
    stop("Set CONTROL consistently to C or T within each group, with at least one control")
  }
  controls <- assignments$group[assignments$control == "C"]
  unlist(lapply(controls, function(reference) {
    other <- setdiff(assignments$group, reference)
    stats::setNames(paste0("G_", other, " - G_", reference), paste0(other, "_vs_", reference))
  }))
}

.explicit_contrasts <- function(table) {
  if (!all(c("ContrastName", "Contrast") %in% names(table))) {
    stop("Supply both ContrastName and Contrast")
  }
  keep <- !.blank(table$Contrast)
  if (!any(keep) || any(keep != !.blank(table$ContrastName)) || anyDuplicated(table$ContrastName[keep])) {
    stop("Each Contrast needs a unique ContrastName and an expression")
  }
  stats::setNames(table$Contrast[keep], table$ContrastName[keep])
}

# A saved design has explicit contrasts, including any that outnumber the samples.
.design_table <- function(design) {
  n <- max(nrow(design$samples), length(design$contrasts))
  table <- design$samples[seq_len(n), , drop = FALSE]
  table$ContrastName <- names(design$contrasts)[seq_len(n)]
  table$Contrast <- unname(design$contrasts)[seq_len(n)]
  table
}

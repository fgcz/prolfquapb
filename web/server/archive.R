size_limit <- 2e9

safe_parts <- function(x) {
  is.character(x) && all(!is.na(x) & !x %in% c("", ".", "..") & !grepl("[/\\\\:[:cntrl:]]", x))
}

# apbCatalogR resolves the table paths recorded in the manifest after extraction.
check_manifest <- function(manifest) {
  if (!identical(manifest$format, "apb2-parsed-levels-parquet") || !safe_parts(names(manifest$levels))) {
    stop("Expected an APB Parquet result.")
  }
  check_paths <- function(item) {
    if (!is.list(item)) {
      return()
    }
    for (key in intersect(names(item), c("file", "directory"))) {
      if (length(item[[key]]) != 1L || !safe_parts(item[[key]])) stop("Invalid path in APB manifest.")
    }
    invisible(lapply(item, check_paths))
  }
  check_paths(manifest)
}

unpack <- function(root) {
  archive <- file.path(root, "upload.zip")
  entries <- zip::zip_list(archive)
  files <- entries[entries$type != "directory" & !startsWith(entries$filename, "__MACOSX/"), ]
  parts <- strsplit(files$filename, "/", fixed = TRUE)
  if (any(files$type != "file") || anyDuplicated(files$filename) || !safe_parts(unlist(parts))) {
    stop("Invalid ZIP path.")
  }
  manifests <- files$filename[basename(files$filename) == "manifest.json"]
  if (length(manifests) != 1L) {
    stop("Upload a ZIP with one APB manifest.json.")
  }
  folder <- dirname(manifests)
  prefix <- if (folder == ".") "" else paste0(folder, "/")
  files <- files[startsWith(files$filename, prefix), ]
  relative <- substring(files$filename, nchar(prefix) + 1L)
  rerun <- "^prolfquapb/[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}/(annotation[.]tsv|settings[.]yaml|record[.]json)$"
  files <- files[relative == "manifest.json" | endsWith(relative, ".parquet") | grepl(rerun, relative), ]
  if (sum(files$uncompressed_size) > size_limit) {
    stop("The extracted APB result exceeds 2 GB.")
  }
  temp <- file.path(root, "unpacked")
  dir.create(temp)
  on.exit(unlink(temp, recursive = TRUE))
  zip::unzip(archive, files = files$filename, exdir = temp, overwrite = FALSE)
  check_manifest(jsonlite::read_json(file.path(temp, manifests)))
  from <- if (folder == ".") temp else file.path(temp, folder)
  if (!file.rename(from, file.path(root, "result.parquet"))) stop("Cannot store the uploaded APB result.")
}

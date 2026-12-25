test_that("the template keeps runs and fills only known sample attributes", {
  blank <- annotation_template(apb_test_result("edge-two-levels.parquet"))
  expect_true(all(is.na(blank$group)))
  expect_true(all(is.na(blank$CONTROL)))
  template <- annotation_template(apb_test_result("edge-prolfquapp.parquet"))
  expect_identical(template$file, c("S0", "S1"))
  expect_identical(template$group, c("A", "B"))
  expect_identical(template$subject, c("s1", "s2"))
})

test_that("controls generate every other group against each control, once", {
  a <- data.frame(
    file = letters[1:4],
    group = c("A", "A", "B", "C"),
    CONTROL = c("C", "C", "C", "T"),
    batch = 1:4
  )
  design <- read_apb_annotation(a, letters[1:5])
  expect_identical(design$samples$file, letters[1:4])
  expect_identical(design$samples$name, letters[1:4])
  expect_identical(design$samples$batch, as.character(1:4))
  expect_equal(
    design$contrasts,
    c(
      B_vs_A = "G_B - G_A",
      C_vs_A = "G_C - G_A",
      A_vs_B = "G_A - G_B",
      C_vs_B = "G_C - G_B"
    )
  )
  a$CONTROL[1] <- "T"
  expect_error(read_apb_annotation(a, a$file), "CONTROL")
})

test_that("a saved annotation preserves contrast-only rows, labels and expressions", {
  a <- data.frame(
    file = c("01", "02", ""),
    group = c("A", "B", ""),
    ContrastName = c("first", "second", "delta"),
    Contrast = c("G_A - G_B", "G_B - G_A", "first - second")
  )
  path <- withr::local_tempfile(fileext = ".csv")
  utils::write.csv(a, path, row.names = FALSE)
  design <- read_apb_annotation(path, c("01", "02"))
  expect_identical(design$samples$file, c("01", "02"))
  expect_identical(design$contrasts, stats::setNames(a$Contrast, a$ContrastName))
  expect_identical(read_apb_annotation(.design_table(design), c("01", "02")), design)
  a$ContrastName[1] <- ""
  expect_error(read_apb_annotation(a, a$file), "ContrastName")
})

test_that("invalid sample rows stop before fitting", {
  files <- c("a", "b")
  a <- data.frame(file = files, group = c("C", "T"), CONTROL = c("C", "T"))
  for (column in names(a)) {
    expect_error(read_apb_annotation(a[setdiff(names(a), column)], files), column)
  }
  expect_error(read_apb_annotation(transform(a, group = c("  ", "T")), files), "group")
  expect_error(read_apb_annotation(transform(a, file = c("a", "a")), files), "duplicate")
  expect_error(read_apb_annotation(a, c("a", "b.raw")), "unknown")
  expect_error(read_apb_annotation(transform(a, file = c("", "b")), files), "file")
  expect_error(read_apb_annotation(transform(a, group = c("a-b", "a_b")), files), "same")
})

test_that("ambiguous group columns leave the group for the user to fill", {
  result <- apbCatalogR::read_parsed_levels(apb_test_result("edge-prolfquapp.parquet"))
  result$levels[[1]]$obs$Experiment <- c("run_1", "run_2")
  a <- annotation_template(result)
  expect_true(all(is.na(a$group)))
  expect_identical(a$subject, c("s1", "s2"))
})

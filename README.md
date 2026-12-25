# prolfquapb

Run prolfqua on an [APB](https://github.com/anndata-omics-bridge/apb2) Parquet result. Each analysis adds its own measurements and contrast tables. Existing measurements and the input annotation stay unchanged.

## Protein inference

For APB inputs enriched by `apb-fasta infer-proteins` or `apb-proteobench run quant --infer-proteins`, peptide-based analyses use the Prozor assignment on the precursor ions. Unassigned features are excluded. The overview still shows missingness across the original features. The contrast tables and exports include winning and subsumed proteins and group sizes.

Normalized peptides and protein summaries use separate `prozor_peptide` and `prozor_protein` levels. Selecting software protein values uses the original protein level. Compare analyses only when their level and assignment agree. Without inference the existing vendor mappings apply.

## Run locally

Install the checkout of [apbCatalogR](https://github.com/anndata-omics-bridge/apbCatalogR) that exports `append_parquet()` and `remove_parquet_tables()` and [prolfqua](https://github.com/fgcz/prolfqua) with their respective `make install` targets, then run `make install` here. Parquet input requires the R package arrow.

### Browser

The [plumber2 server](web/server.R) serves the [TypeScript UI](web/src) and calls the same prolfquapb functions as the CLI. Install the R packages above, including prolfqua with `facade_schema()`, plus plumber2 (at least 0.2.0), jsonvalidate, later, openssl, processx and zip (at least 2.3.3). Install exploreDE for H5AD downloads.

Build the UI with Node 20.19 or newer. The example preparation step requires the [benchmark](https://github.com/prolfqua/prolfquabenchmark) checkout alongside this repository with converted APB data in `results/zenodo_benchmark/inputs`.

```sh
cd web
npm ci
npm run examples
npm run build
Rscript --vanilla server.R
```

Open [prolfqua locally](http://127.0.0.1:8771/prolfqua). On subsequent starts run `Rscript --vanilla server.R` from the same directory. The server listens on loopback, handles requests at `/prolfqua/api` and runs one fit at a time in a background R process. Keep each workspace link private. Anyone who can reach the server and has the link can edit or delete the workspace. Inactive workspaces expire after 30 days.

The [example preparation script](web/examples.R) stages all 12 APB inputs from the [benchmark configuration](https://github.com/prolfqua/prolfquabenchmark/blob/8511ceb/config/config.yaml). They cover Q Exactive, IonStar, CPTAC, single cell, Astral, diaPASEF and plasma. Each click opens a separate copy with group assignments. The source link on each card identifies the input. Two examples for getting started are shown below.

| Benchmark input | Runs | Initial comparisons | Source |
|---|---:|---|---|
| Q Exactive, MaxQuant | 6 | B against A | [Zenodo 24418695](https://zenodo.org/records/24418695) |
| IonStar, MaxQuant | 20 | b, c, d and e against a | [Zenodo 25164497](https://zenodo.org/records/25164497) |

IonStar uses the dilution field from the benchmark configuration. The examples start with the prolfquapb fit defaults. To reproduce the benchmark's normalization choose `robscale_lowcv`.

For on-demand APB Studio inputs, mount the published `proteobench/proteobench_run/hdf5` directory read-only as `web/proteobench` (in Docker, `/opt/prolfquapb/proteobench`). The app reads the successful Studio reports on startup and checks their ion measurements and protein assignments against apbCatalogR. Search by instrument, software or submission ID. The first request runs APB2 to convert the existing MuData to APB Parquet and computes sample QC. The app reads the published `condition` values and sets A as the control. Later requests reuse the cached conversion under `.benchmarks` in the store. Workspace expiration leaves this cache in place. Outside Docker the Studio reader requires Python 3.13 with `apb2==0.1.5` on the server's path.

**Overview** shows sample names, group and subject assignments and detected features per run. Edit sample labels or exclude runs here. The quality plots keep all original runs visible. PCA uses features observed in every run.

**Missingness** shows one feature per row and one run per column. Black means the intensity is missing and white means it was measured. The heatmap uses binary distance to cluster up to 10,000 evenly spaced features with at least one missing value. The totals include all APB entries. A feature can be identified without a positive intensity in any run, giving an all-black row.

**Missingness by group** counts features by the number of missing runs in each group, shows the cumulative counts and plots the density of log₁₀ mean intensity for each missing count. Each mean uses the measured intensities in that group. Features without a measurement in the group contribute to the counts only.

**Normalization** previews the included runs after the same filtering as the analysis and before any protein rollup. Choose `vsn`, `robscale`, `robscale_lowcv` or `log2` (no normalization). Compare density curves, SD against mean intensity, and distributions of within-group and overall variability. The mean–SD plots fit a LOESS curve to the displayed points (up to 2,000 features) before and after transformation. The heatmap shows up to 100 features with the highest observed SD, standardized by row. Optional sample-based imputation fills missing cells at the first percentile of each sample for the heatmap and PCA only. The rows keep the same order on both heatmaps.

The checks use the same random subset of up to 1,000 input features across previews. The group share of variance is pooled over estimable fits. The optional null-split check uses limma on up to ten distinct splits within groups. It summarizes the fraction of p-values below 0.05, the largest number of FDR hits below 0.05, and the median KS distance from uniform. This checks calibration for limma on those inputs. Editing the samples or switching between peptide and software protein measurements clears the previews.

**Differential expression** uses the selected normalization and the model’s own missing-value handling. Choose controls and contrasts here, then run a named analysis, inspect results or compare fits. Download the APB ZIP to retain the complete analyses and their fitted designs, then upload that ZIP to reopen them. The upload and extracted APB size limits are each 2 GB.

Run `npm test` after staging the examples. The HTTP tests check the catalogue and fit Q Exactive and IonStar on temporary copies, compare repeated analyses, export and restore a ZIP, and check that deleting one analysis leaves the other available.

For the mobile browser tests, run `npx playwright install chromium webkit` once, then `npm run build` and `npm run test:mobile` from [web](web). The tests use temporary workspaces and check benchmark taps, a failed request, retry and Back in both browsers.

### Docker

The [Docker workflow](.github/workflows/docker.yml) builds native Linux ARM64 and AMD64 images. Pull requests run the build and tests. On main, version tags and manual runs, CI publishes both architectures to GHCR under `sha-<full commit>`. A version tag also names the combined image. The workflow summary gives its digest. The [Dockerfile](Dockerfile) pins the three GitHub package revisions and labels the image with them.

Node builds the UI. The running container uses R and listens on port 8000. Keep the examples outside the image. After staging them with `npm run examples` in [web](web), run the following from the repository root on Linux.

```sh
docker build -t prolfquapb:local .
data=$(mktemp -d)
mkdir "$data/store" "$data/tmp"
docker run --rm --init --read-only --cap-drop ALL --user "$(id -u):$(id -g)" \
  -p 127.0.0.1:8772:8000 -e HOME=/data/tmp -e TMPDIR=/data/tmp \
  -v "$data/store:/data/store" -v "$data/tmp:/data/tmp" \
  -v "$PWD/web/examples:/opt/prolfquapb/examples:ro" prolfquapb:local
```

Open [the container locally](http://127.0.0.1:8772/prolfqua). Reuse the same `data` directory to reopen existing workspace links. In production, Caddy forwards the complete `/prolfqua` prefix. The service joins the portal network with no published host port. The host mounts `store`, `tmp` and read-only `examples` from `/scratch/webappstorage/prolfquapb`. Use `examples/index.json` and the corresponding staged folders, or an empty array for a Studio-only deployment. Keep the workspace directory private.

### Command line

Start from a working copy of the APB directory. Run one analysis at a time on that copy.

```sh
exec/prolfquapb --template result.parquet > samples.tsv
```

Edit the table before running. Keep `file` exactly as printed. Omit a run by deleting its row. Give every included sample a `group`, mark controls with `C` and other groups with `T` in `CONTROL`. A `subject` repeated across all groups adds a pairing term when there are at least two subjects. You can also use CSV or XLSX.

```sh
exec/prolfquapb result.parquet first samples.tsv
```

By default, prolfqua applies VSN to peptides, aggregates with median polish and fits `lm_impute` at protein level. A precursor-only result supplies peptides by summing precursor intensities after filtering available q-values at 0.01. The analysis omits decoys and intensities below four. It keeps and flags contaminants. The significance flag requires FDR below 0.1 and absolute log2 fold change above one.

For another analysis, pass a new name and an optional YAML file. This example fits ROPECA on peptides and reports protein contrasts.

```yaml
level: protein
values: peptide
normalization: robscale_lowcv
method: ropeca_nested
```

```sh
exec/prolfquapb result.parquet nested samples.tsv settings.yaml
```

Choose `level: peptide` with a same-level method such as `limma` for peptide contrasts. Use both `level: protein` and `values: protein` for the software's protein measurements. A method can also be a YAML mapping with `name` and its prolfqua parameters.

## Inspect or rerun

```r
library(prolfquapb)
first <- read_dea("result.parquet", "first")
head(first)
```

The result contains the normalized layer, aggregated protein values where applicable, and one `varm` table per contrast. Each name starts with the analysis name. Excluded samples and filtered features retain their original positions and have missing values in the new tables.

The analysis folder holds the fitted annotation, settings and prolfqua record. Review the record for filtering, convergence warnings and failed fits. To change contrasts, edit a copy of the saved annotation. Its `ContrastName` and `Contrast` columns replace `CONTROL`. Expressions can use group terms such as `G_B - G_A` or reference earlier named contrasts. Additional contrasts may use rows with no sample.

```sh
saved=result.parquet/prolfquapb/first
exec/prolfquapb result.parquet rerun "$saved/annotation.tsv" "$saved/settings.yaml"
```

**Copy or zip the entire result directory to preserve a rerunnable analysis.** Reading and rewriting a result with Python's `apb2` preserves the measurements and contrasts but drops the separate annotation, settings and analysis record that prolfquapb needs.

Use `?prolfquapb::LFQData_from_apb` for the lower-level reader and a runnable example with the catalog test bundle.

## Export

```sh
exec/prolfquapb --export result.parquet first first.xlsx
exec/prolfquapb --export result.parquet first first.h5ad
```

Excel carries the annotation and all contrast rows, including available FASTA fields. The optional exploreDE package writes the H5AD file. Its format requires a test group and a reference group per contrast. Use Excel or APB for differences of differences.

Open the export in R with `exploreDE::exploreDE("first.h5ad")`. The volcano plot starts with its own cutoffs. To compare with the CLI significance flags, select FDR, set the p-value threshold to 0.1 and the log2 fold change threshold to 1.

## Compare analyses

Use matching contrast names and the same output level. Comparison status follows prolfqua's FDR-only rule at 0.1.

```sh
exec/prolfquapb --compare result.parquet comparison.xlsx first nested
```

The workbook contains the aligned contrast rows, coverage and conflicts. In R, use `compare_deas("result.parquet", c("first", "nested"))` for the underlying `ContrastsComparison`.

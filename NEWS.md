# prolfquapb 0.0.1

* Analyze Studio results with Prozor assignments even when the vendor supplies no protein groups. See group counts, winning and subsumed proteins in the app and exports. Software protein values remain separate.
* `LFQData_from_apb()` moves here from prolfquapp. Read an APB level into prolfqua by catalog key, with the same arguments and analysis record.
* Start with the APB sample annotation and edit it in CSV, TSV or Excel. Omit runs to exclude them, then supply controls or named contrast expressions. Blank groups stop the analysis.
* `run_dea()` saves named protein, nested and peptide analyses in an APB Parquet result. `read_dea()` retrieves the fitted contrasts. Each analysis keeps its own annotation, settings and prolfqua record.
* The command line generates an annotation template and runs a named analysis from a table and optional YAML settings.
* Export annotated contrasts to Excel and two-group analyses to exploreDE H5AD.
* Compare saved analyses at the same level by feature and contrast, including coverage, sign and significance conflicts.
* An unknown method now stops the analysis before any APB tables are read or data are processed.
* When several annotation fields match group or subject, the template now leaves that column blank so you can choose its values.
* Open a private working copy of Q Exactive or IonStar from the Zenodo benchmark inputs, or upload an APB ZIP. Workspaces keep named analyses, support downloads and expire after 30 days of inactivity.
* In the browser, edit groups and contrasts, review sample quality, run models, inspect volcano plots and compare analyses. Uploading a downloaded APB ZIP restores the saved fits.
* Serve the TypeScript UI and REST API at `/prolfqua` with plumber2. After building the UI, start the app directly from R. Existing workspace links still work.
* Run the web app as a non-root Docker container with separate mounts for benchmark examples, workspaces and temporary files.
* Opening a benchmark keeps progress and errors in view on phones. The workspace opens at the sample list, and Back returns to the examples.
* Review sample labels, per-run counts and detection patterns in Overview. Preview VSN, robust scaling, low-CV robust scaling or log2 in Normalization, then fit and compare analyses in Differential expression.
* Compare intensity distributions, variability and group variance, and run an optional null-split check. Sample-specific filling for the heatmap and PCA leaves the measurements used for testing unchanged.
* Empty or unreadable replies now identify the operation and HTTP status. An unmatched API request reports the method the server received.
* Failed null-split checks show an error and retry control beside the check. If only the status request failed, resume the existing job without submitting another one.
* Overview uses the QC report's black-and-white missingness heatmap and shows counts, cumulative counts and intensity densities by group. It distinguishes features measured in every run, some runs or none.
* The mean–SD plots in Normalization now show a LOESS trend before and after transformation.
* Open the benchmark's CPTAC peptide and IonStar protein tables and use the assigned razor proteins for Q Exactive FragPipe ions.
* Stage the 12 benchmark inputs locally and search the published ProteoBench results in APB Studio by instrument, software or submission ID. The server converts a selected MuData file once and caches it for future private copies.
* Follow upload and benchmark preparation progress on desktop and mobile. Status messages and spinners cover workspace preparation, plots, normalization, model fits, comparisons and export preparation.

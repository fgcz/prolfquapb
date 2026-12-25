# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS ui
WORKDIR /ui
COPY web/package*.json ./
RUN npm ci
COPY web/index.html web/tsconfig.json web/vite.config.ts ./
COPY web/src src
COPY web/tests tests
RUN npm run build && ./node_modules/.bin/tsx --test tests/design.test.ts

FROM rocker/r2u:noble@sha256:cba79a1ae43bc489581624a88d70944e33038b7997c6d58776fc41073c275360 AS runtime-deps
ENV OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
# R binaries for prolfqua's model families, APB Parquet, plumber2 and exploreDE.
RUN apt-get update -qq --error-on=any && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    curl r-bioc-clusterprofiler r-bioc-complexheatmap r-bioc-deseq2 r-bioc-enrichplot r-bioc-limma \
    r-bioc-preprocesscore r-bioc-rhdf5 r-bioc-s4vectors r-bioc-scuttle r-bioc-summarizedexperiment r-bioc-vsn \
    r-cran-arrow r-cran-circlize r-cran-colorspace r-cran-colourpicker r-cran-cowplot r-cran-curl \
    r-cran-data.table r-cran-dendextend r-cran-dplyr r-cran-dt r-cran-fresh r-cran-ggally r-cran-ggbeeswarm \
    r-cran-ggplot2 r-cran-ggprism r-cran-ggpubr r-cran-ggrepel r-cran-ggvenn r-cran-gtools r-cran-jsonlite \
    r-cran-jsonvalidate r-cran-kableextra r-cran-later r-cran-lme4 r-cran-lmertest r-cran-logistf r-cran-mass \
    r-cran-matrix r-cran-matrixstats r-cran-officer r-cran-openssl r-cran-openxlsx r-cran-plotly r-cran-plumber2 \
    r-cran-processx r-cran-purrr r-cran-qs2 r-cran-r6 r-cran-rcolorbrewer r-cran-readr r-cran-readxl \
    r-cran-reticulate r-cran-rfit r-cran-rlang r-cran-rstatix r-cran-scales r-cran-shiny r-cran-shinycssloaders \
    r-cran-shinydashboard r-cran-shinyjs r-cran-sortable r-cran-statmod r-cran-stringi r-cran-testthat \
    r-cran-tibble r-cran-tidyr r-cran-vegan r-cran-waiter r-cran-withr r-cran-writexl r-cran-xml2 r-cran-yaml \
    r-cran-zip && rm -rf /var/lib/apt/lists/*

# These two Bioconductor packages have no r2u binary.
RUN cd /tmp && bioc=https://bioconductor.org/packages/3.24/bioc/src/contrib && \
    curl -fsSL --retry 3 $bioc/anndataR_1.4.0.tar.gz -o anndataR.tar.gz && \
    curl -fsSL --retry 3 $bioc/limpa_1.6.0.tar.gz -o limpa.tar.gz && \
    echo 'c6eae11aa3ccc023cb551757a02ea6d7777b2b65552f91d5d15ae2c1181d42ec  anndataR.tar.gz' | sha256sum -c - && \
    echo 'bb563dfc3005e45bec88657c7533235ee58e555ffe559b8728630a2b1505b288  limpa.tar.gz' | sha256sum -c - && \
    R CMD INSTALL anndataR.tar.gz limpa.tar.gz && rm anndataR.tar.gz limpa.tar.gz

FROM ghcr.io/astral-sh/uv:0.9.27@sha256:143b40f4ab56a780f43377604702107b5a35f83a4453daf1e4be691358718a6a AS uv
FROM runtime-deps AS studio
ENV UV_PYTHON_INSTALL_DIR=/opt/python
RUN --mount=from=uv,source=/uv,target=/bin/uv \
    uv venv --python 3.13.9 /opt/studio && \
    uv pip install --no-cache --python /opt/studio/bin/python apb2==0.1.5 && \
    /opt/studio/bin/python -c 'from apb2.parserV2.parse_quant.io.formats import read_parsed_levels, write_parsed_levels'

FROM runtime-deps AS app
ARG APBCATALOGR_REV=bfae50cc6d16cdd5f09e0be4a213eca73381c08b
ARG PROLFQUA_REV=c77d374972ee2ec24aecf37f4a2f5f9e14c88200
ARG EXPLOREDE_REV=39bad967aaa1abbdf7350d0fe9a7403f7f09175b
LABEL org.prolfqua.apbcatalogr.revision=$APBCATALOGR_REV \
      org.prolfqua.prolfqua.revision=$PROLFQUA_REV \
      org.prolfqua.explorede.revision=$EXPLOREDE_REV
RUN cd /tmp && github=https://codeload.github.com && \
    curl -fsSL --retry 3 "$github/anndata-omics-bridge/apbCatalogR/tar.gz/$APBCATALOGR_REV" -o catalog.tar.gz && \
    curl -fsSL --retry 3 "$github/fgcz/prolfqua/tar.gz/$PROLFQUA_REV" -o lfq.tar.gz && \
    curl -fsSL --retry 3 "$github/fgcz/exploreDE/tar.gz/$EXPLOREDE_REV" -o explore.tar.gz && \
    R CMD INSTALL catalog.tar.gz lfq.tar.gz explore.tar.gz && rm catalog.tar.gz lfq.tar.gz explore.tar.gz

WORKDIR /opt/prolfquapb
RUN --mount=type=bind,source=.,target=/src,readonly \
    R CMD INSTALL --install-tests /src && \
    Rscript --vanilla -e 'testthat::test_package("prolfquapb", stop_on_failure = TRUE)' && \
    cd /src/web && Rscript --vanilla tests/server.R
COPY --from=studio /opt/python /opt/python
COPY --from=studio /opt/studio /opt/studio
ENV PATH="/opt/studio/bin:${PATH}" POLARS_MAX_THREADS=2
COPY web/inspect.R web/server.R ./
COPY web/server server
COPY --from=ui /ui/dist dist
RUN mkdir -p examples /data/store && chown 10001:10001 /data/store
ENV PROLFQUAPB_HOST=0.0.0.0 PORT=8000 HOME=/tmp
USER 10001:10001
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --start-interval=3s \
    CMD curl -fsS --max-time 8 http://127.0.0.1:8000/prolfqua/api/examples >/dev/null || exit 1
CMD ["Rscript", "--vanilla", "server.R", "/data/store"]

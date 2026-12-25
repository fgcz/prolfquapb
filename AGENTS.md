# prolfquapb: agent guide

prolfquapb runs prolfqua on results of the AnnData Proteomics Bridge (APB) and adds normalized values and contrasts to them. It has a command line and a REST server with a TypeScript UI.

The plan, its decisions and its open questions are in [TODO_prolfquapb.md](../TODO/prolfquapb/TODO_prolfquapb.md). Read it before changing code.

## Rules

- Input is an APB result; no vendor readers
- Fields are read through apbCatalogR by catalog key, not by vendor column name
- Call the exported API of prolfqua; do not depend on prolfquapp
- The command line and the server call the same functions
- Changes to the APB file format belong in apbCatalogR

## Changelog

Record every change to the code or the user-visible behaviour in `NEWS.md`, under the current `DESCRIPTION` version.

## Commands

`make document`, `make test`, `make check-fast`, `make lint`, `make install`, as in every R package of the workspace.

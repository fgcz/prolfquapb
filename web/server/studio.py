"""Index public ProteoBench outputs, or transcode one selected MuData file using APB2."""

import json
import re
import sys
from pathlib import Path

ROOT = Path("proteobench")
PUBLIC = "https://apps-dev.bfabric.org/proteobridge/apb-studio/data/proteobench/proteobench_run/hdf5/"


def catalogue():
    for item in json.loads((ROOT / "run.json").read_text())["reports"]:
        report_path = item["path"]
        if not re.fullmatch(r"reports/[a-f0-9]{16}\.json", report_path):
            raise ValueError("Invalid Studio report path")
        report = json.loads((ROOT / report_path).read_text())
        if report["status"] != "succeeded":
            continue
        paths = {out["path"] for step in report["steps"] for out in step["outputs"]
                 if out["path"].endswith("/scored.h5mu")}
        if not paths:
            continue
        absolute, = paths
        relative = Path(*Path(absolute).parts[-4:])
        if not re.fullmatch(r"artifacts/[a-f0-9]{16}/[a-f0-9]{32}/scored\.h5mu", str(relative)):
            raise ValueError("Invalid Studio artifact path")
        path = ROOT / relative
        meta = json.loads(path.with_suffix(".h5mu.apb.json").read_text())
        if meta["artifact"]["size_bytes"] != path.stat().st_size:
            continue
        levels = {level["name"]: level for level in meta["levels"]}
        ion = levels["peptidoform_ion"]
        if "condition" not in {col["name"] for col in ion["obs"]["columns"]}:
            continue
        rule = ion["apb"]["parse"]["provenance"]["rule_json"]
        inference = ion["apb"].get("fasta", {}).get("result", {}).get("protein_inference")
        if inference is not None:
            tables = {table["name"]: table for table in ion["aligned"]["varm"]}
            table = tables.get("fasta_inference")
            if not table or inference["assigned"] == 0 or inference["inferred_groups"] == 0:
                continue
            if "inferred_protein_assignment" not in {col["name"] for col in table["columns"]}:
                continue
        dataset = report["dataset"]
        submission = dataset["dataset"].split("/")[-1]
        acquisition, instrument = dataset["module"].split("_", 1)
        instrument, _, modifier = instrument.partition("_")
        names = {"qexactive": "Q Exactive", "diapasef": "diaPASEF", "singlecell": "Single cell",
                 "timstof": "timsTOF", "zenotof": "ZenoTOF", "aif": "AIF"}
        module = f"{names.get(instrument, instrument.title())} {acquisition.upper()}"
        if modifier == "lowinput":
            module += " low input"
        yield {
            "id": "pb_" + submission,
            "label": f"{module} · {submission[:8]}",
            "software": dataset["software_name"],
            "source": PUBLIC + report_path,
            "runs": ion["dimensions"]["observations"],
            "levels": {k: v["dimensions"]["variables"] for k, v in levels.items()},
            "studio": str(relative),
            "inference": inference,
            "rule": {
                "software": rule["software_name"],
                "pattern": rule["software_version_pattern"],
                "fields": [field["name"] for field in ion["var"]["columns"] + ion["layers"]],
            },
        }


if __name__ == "__main__":
    if len(sys.argv) == 1:
        print(json.dumps(list(catalogue())))
    else:
        from apb2.api import read_parsed_levels, write_parsed_levels

        source = (ROOT / sys.argv[1]).resolve(strict=True)
        if not source.is_relative_to(ROOT.resolve()) or source.name != "scored.h5mu":
            raise ValueError("Expected a published ProteoBench result")
        write_parsed_levels(read_parsed_levels(source), Path(sys.argv[2]) / "result.parquet")

"""Prepare and train the four-class CWRU 48 kHz integration benchmark."""
import argparse
from collections import Counter, defaultdict
import io
from pathlib import Path
import re

import numpy as np
from scipy.io import loadmat
from scipy.signal import resample_poly
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, recall_score

from prepare_ottawa import FEATURES, features, json_bytes, sha
from tree_models import MODELS, aggregate, calibrated, fit, temperature

LABELS = ["healthy", "inner", "outer", "ball"]
FAULTS = {
    "train": {"inner": (109, 110, 111, 112), "outer": (135, 136, 137, 138), "ball": (122, 123, 124, 125)},
    "calibration": {"inner": (174, 175, 176, 177), "outer": (201, 202, 203, 204), "ball": (189, 190, 191, 192)},
    "validation": {"inner": (213, 214, 215, 217), "outer": (238, 239, 240, 241), "ball": (226, 227, 228, 229)},
}
NORMAL = {"train": (97,), "calibration": (98, 99), "validation": (100,)}
SIZES = {"train": "007", "calibration": "014", "validation": "021"}
SOURCE = "https://engineering.case.edu/sites/default/files/"
CHANNEL_PATTERN = re.compile(r"X\d+_(DE|FE|BA)_time")
MODELS_TO_PUBLISH = ("M01", "M02", "M03")
WINDOW = 2048
WINDOWS_PER_RECORD = 24
SEED = 11


def representation(samples):
    filtered = resample_poly(samples, 1, 4)
    possible = len(filtered) // WINDOW
    n = min(WINDOWS_PER_RECORD, possible)
    if n < 8:
        raise ValueError("Insufficient nonoverlapping windows")
    starts = np.linspace(0, possible - 1, n, dtype=int) * WINDOW
    windows = np.stack([filtered[first:first + WINDOW] for first in starts])
    return np.asarray(features(windows, 12000), dtype="<f4")


def inspect(raw_dir):
    splits = {partition: [] for partition in NORMAL}
    matrices = {partition: [] for partition in NORMAL}
    all_hashes = defaultdict(list)
    evaluated_hashes = set()
    exclusions = []
    for partition in splits:
        for label, ids in {"healthy": NORMAL[partition], **FAULTS[partition]}.items():
            for file_id in ids:
                name = f"{file_id}.mat"
                path = raw_dir / name
                key = f"X{file_id:03d}_DE_time"
                try:
                    data = path.read_bytes()
                    mat = loadmat(io.BytesIO(data))
                except (OSError, ValueError):
                    exclusions.append({"file": name, "reason": "Source unavailable or unreadable"})
                    continue
                for variable, value in mat.items():
                    if CHANNEL_PATTERN.fullmatch(variable):
                        digest = sha(np.asarray(value, dtype="<f8").ravel().tobytes())
                        all_hashes[digest].append({"file": name, "channel": variable, "partition": partition})
                samples = np.asarray(mat.get(key, ()), dtype="<f8").ravel()
                if not samples.size or not np.isfinite(samples).all():
                    exclusions.append({"file": name, "reason": f"Expected {key} missing or invalid"})
                    continue
                signal_hash = sha(samples.tobytes())
                if signal_hash in evaluated_hashes:
                    exclusions.append({"file": name, "reason": "Selected DE channel already present"})
                    continue
                try:
                    table = representation(samples)
                except ValueError as issue:
                    exclusions.append({"file": name, "reason": str(issue)})
                    continue
                evaluated_hashes.add(signal_hash)
                normal = label == "healthy"
                track = "normal-98-99" if file_id in (98, 99) else f"normal-{file_id}"
                splits[partition].append({
                    "id": str(file_id), "label": LABELS.index(label), "file": name,
                    "group": track if normal else f"{label}-{SIZES[partition]}",
                    "loadHP": file_id - 97 if normal else ids.index(file_id),
                    "sourceSha256": sha(data), "url": SOURCE + name, "channel": key,
                    "channelSha256": signal_hash, "rows": len(table),
                })
                matrices[partition].append(table)
    duplicates = [{"sha256": key, "occurrences": locations} for key, locations in all_hashes.items() if len(locations) > 1]
    if any(len({row["partition"] for row in overlap["occurrences"]}) > 1 for overlap in duplicates):
        raise ValueError("A source channel appears in multiple partitions. Review the split.")
    for partition, recordings in splits.items():
        if set(row["label"] for row in recordings) != set(range(len(LABELS))):
            raise ValueError(f"Missing classes from {partition}")
    print("Recordings:", {partition: dict(Counter(LABELS[row["label"]] for row in rows))
                           for partition, rows in splits.items()})
    print("Duplicate source channels:", [[(row["file"], row["channel"]) for row in item["occurrences"]]
                                         for item in duplicates])
    print("Exclusions:", exclusions)
    packs = {partition: {"features": np.concatenate(matrices[partition]),
                          "labels": np.repeat([row["label"] for row in splits[partition]],
                                              [row["rows"] for row in splits[partition]])}
             for partition in splits}
    return splits, packs, duplicates, exclusions


def publish(raw_dir, out):
    splits, data, duplicates, exclusions = inspect(raw_dir)
    out.mkdir(parents=True, exist_ok=True)
    features_validation = data["validation"]["features"]
    payload = features_validation.tobytes()
    tensor_hash = sha(payload)
    tensor_file = f"features-{tensor_hash[:16]}.f32"
    (out / tensor_file).write_bytes(payload)
    dsp = {"id": "cwru-de-12000-fft-v1", "channel": "DE", "originalSampleRate": 48000,
           "sampleRate": 12000, "windowSamples": WINDOW, "maximumWindowsPerTrial": WINDOWS_PER_RECORD,
           "resampling": "scipy.signal.resample_poly 1/4", "features": FEATURES}
    dsp["sha256"] = sha(json_bytes(dsp))
    protocol = {"id": "cwru-48k-integration-v1", "purpose": "integration", "seed": SEED,
                "cohort": {"train": ["97", "0.007 in"], "calibration": ["98, 99", "0.014 in"],
                           "validation": ["100", "0.021 in"]},
                "aggregation": "Mean calibrated probabilities per original recording",
                "ranking": "Macro F1 across the four configured classes"}
    protocol["sha256"] = sha(json_bytes(protocol))
    models = {}
    for model_id in MODELS_TO_PUBLISH:
        portable, cal, validation = fit(model_id, data["train"], data["calibration"], data["validation"], SEED)
        temp = temperature(aggregate(cal, splits["calibration"]),
                           [row["label"] for row in splits["calibration"]])
        probs = calibrated(aggregate(validation, splits["validation"]), temp)
        actual = [row["label"] for row in splits["validation"]]
        predicted = probs.argmax(axis=1)
        indices = list(range(len(LABELS)))
        metrics = {"accuracy": accuracy_score(actual, predicted),
                   "macroF1": f1_score(actual, predicted, labels=indices, average="macro", zero_division=0),
                   "macroRecall": recall_score(actual, predicted, labels=indices, average="macro", zero_division=0),
                   "confusion": confusion_matrix(actual, predicted, labels=indices).tolist(), "trials": len(actual)}
        artifact = json_bytes(portable)
        digest = sha(artifact)
        name = f"{model_id}-{digest[:16]}.json"
        (out / name).write_bytes(artifact)
        models[model_id] = {"architecture": MODELS[model_id], "input": "features", "kind": "classification",
                            "runtime": "trees", "config": {"temperature": temp},
                            "artifactSha256": digest, "file": name, "nativeValidation": metrics}
        print(model_id, metrics)
    manifest = {
        "id": "cwru-48k-v1-dev", "dataset": "CWRU", "version": "48k-v1",
        "citation": "Case Western Reserve University Bearing Data Center, Normal Baseline and 48k Drive End Bearing Fault Data",
        "url": "https://engineering.case.edu/bearingdatacenter/download-data-file",
        "scope": "Single-rig engineering benchmark. Fault severity 0.021 in and baseline recording 100 held out; specimen-independent and field validation have not been established.",
        "scopeMn": "Нэг лабораторийн стендийн жишиг үнэлгээ. 0.021 инчийн гэмтлийн бичлэгүүд болон хэвийн 100-р бичлэгийг сургалтаас тусгаарласан. Талбайн ба бие даасан биетийн баталгаа тусдаа шаардлагатай.",
        "labelOrder": LABELS, "splits": splits, "splitSha256": sha(json_bytes(splits)),
        "dsp": dsp, "protocol": protocol, "validationInputs": {"features": {
            "file": tensor_file, "sha256": tensor_hash, "shape": list(features_validation.shape),
        }},
        "sourceFiles": [row for partition in splits.values() for row in partition],
        "dataPackHashes": {partition: sha(pack["features"].tobytes() + pack["labels"].astype("<i8").tobytes())
                           for partition, pack in data.items()},
        "duplicateChannels": duplicates, "exclusions": exclusions, "models": models,
    }
    (out / "release.json").write_bytes(json_bytes(manifest))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("raw_dir", type=Path)
    cli.add_argument("release", type=Path)
    args = cli.parse_args()
    publish(args.raw_dir, args.release)

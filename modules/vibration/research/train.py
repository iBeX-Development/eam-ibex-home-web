"""Train and validate independent model attempts against a locked Ottawa release."""
import argparse
import datetime
import hashlib
import io
import json
import subprocess
import sys
import tempfile
import os
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

# Native math libraries must respect the per-job CPU profile, including on retry.
for env_key in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[env_key] = "1"

import numpy as np
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, recall_score, roc_auc_score

from prepare_ottawa import json_bytes
from tree_models import MODELS as TREE_MODELS
from tree_models import aggregate, calibrated, fit, temperature

DEEP_MODELS = {
    "M04": ("WDCNN", "wave"), "M05": ("1D-ResNet", "wave"),
    "M06": ("ResNet-18 · 16-channel stem", "spectrogram"), "M07": ("EfficientNet-B0", "spectrogram"),
    "M08": ("CNN–Attention Hybrid", "spectrogram"), "M09": ("1D-CNN + BiGRU", "wave"),
    "M10": ("Time-Series Transformer", "sequence"),
}
MODEL_IDS = [f"M{i:02d}" for i in range(1, 13)]
BASE_IDS = ["M01", "M02", "M03"]


def timestamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="microseconds")


def save_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(json_bytes(value))
    temporary.replace(path)


def metrics(expected, estimates, anomaly=False, threshold=None):
    labels = [0, 1] if anomaly else [0, 1, 2]
    predicted = (estimates >= threshold).astype(int) if anomaly else estimates.argmax(axis=1)
    output = {
        "trials": len(expected),
        "accuracy": float(accuracy_score(expected, predicted)),
        "macroF1": float(f1_score(expected, predicted, average="macro", labels=labels, zero_division=0)),
        "macroRecall": float(recall_score(expected, predicted, average="macro", labels=labels, zero_division=0)),
        "confusion": confusion_matrix(expected, predicted, labels=labels).tolist(),
    }
    if anomaly:
        output.update({"auroc": float(roc_auc_score(expected, estimates)), "threshold": threshold})
    return output


def train_one(model_id, data_path, destination, attempt, seed, fit_gate=None):
    started = timestamp()
    timer = time.perf_counter()
    destination.mkdir(parents=True, exist_ok=True)
    references = json.loads((data_path / "input.json").read_bytes())
    partitions = references["splits"]
    data = {}
    for part in ("train", "calibration", "validation"):
        payload = (data_path / f"{part}.npz").read_bytes()
        if hashlib.sha256(payload).hexdigest() != references["dataPackHashes"][part]:
            raise ValueError(f"Locked partition differs: {part}")
        with np.load(io.BytesIO(payload), allow_pickle=False) as table:
            data[part] = dict(table)
    anomaly = model_id == "M11"
    details = {}
    log = [{"at": started, "stage": "fit", "detail": "Loaded locked Ottawa train, calibration and validation partitions."}]
    if model_id in TREE_MODELS:
        artifact = destination / f"{model_id}.json"
        export, cal, scores = fit(model_id, *(data[key] for key in data), seed, fit_gate)
        save_json(artifact, export)
        architecture, input_key, runtime = TREE_MODELS[model_id], "features", "trees"
        details["featureImportance"] = export.get("featureImportance")
        details["trees"] = len(export["trees"])
    else:
        from neural_models import fit as fit_neural
        artifact = destination / f"{model_id}.onnx"
        architecture, input_key = DEEP_MODELS[model_id]
        runtime = "onnx"
        cal, scores, details = fit_neural(model_id, *(data[key] for key in data), seed, artifact)
    cal_expected = np.asarray([row["label"] for row in partitions["calibration"]])
    val_expected = np.asarray([row["label"] for row in partitions["validation"]])
    if anomaly:
        threshold = float(np.quantile(aggregate(cal, partitions["calibration"])[cal_expected == 0], .95))
        result = metrics((val_expected != 0).astype(int), aggregate(scores, partitions["validation"]), True, threshold)
        config = {"threshold": threshold}
    else:
        temp = temperature(aggregate(cal, partitions["calibration"]), cal_expected)
        # Calibration is applied at trial level after aggregating windows.
        scores_by_trial = calibrated(aggregate(scores, partitions["validation"]), temp)
        result = metrics(val_expected, scores_by_trial)
        config = {"temperature": temp}
    validation_note = "Native and portable tree predictions agree." if model_id in TREE_MODELS else "Native validation complete. ONNX graph and shapes verified."
    log.append({"at": timestamp(), "stage": "validate", "detail": validation_note})
    result.update({
        "modelId": model_id, "jobId": f"{model_id}-fit", "attempt": attempt, "architecture": architecture,
        "input": input_key, "kind": "anomaly" if anomaly else "classification",
        "runtime": runtime, "artifact": artifact.name, "artifactSha256": hashlib.sha256(artifact.read_bytes()).hexdigest(),
        "splitSha256": references["splitSha256"], "dataPackHashes": references["dataPackHashes"], "seed": seed, "startedAt": started, "endedAt": timestamp(),
        "durationMs": round((time.perf_counter() - timer) * 1000), "parameters": details, "config": config, "log": log,
    })
    if not anomaly:
        result["validationProbabilities"] = scores_by_trial.tolist()
    save_json(destination / f"{model_id}.result.json", result)
    return result


def train_ensemble(data_path, destination, attempt, seed, base_results):
    started = timestamp()
    timer = time.perf_counter()
    refs = json.loads((data_path / "input.json").read_bytes())
    if any(item["splitSha256"] != refs["splitSha256"] or item["dataPackHashes"] != refs["dataPackHashes"]
           or item["seed"] != seed for item in base_results):
        raise ValueError("Ensemble bases must share the same locked cohort and seed")
    probabilities = np.mean([item["validationProbabilities"] for item in base_results], axis=0)
    expected = np.asarray([row["label"] for row in refs["splits"]["validation"]])
    config = {"bases": [item["modelId"] for item in base_results], "weights": [1 / len(base_results)] * len(base_results)}
    artifact = destination / "M12.json"
    save_json(artifact, config)
    result = metrics(expected, probabilities) | {
        "modelId": "M12", "jobId": "M12-fit", "attempt": attempt, "architecture": "Calibrated Soft Voting",
        "kind": "classification", "runtime": "ensemble", "input": "features", "artifact": artifact.name,
        "artifactSha256": hashlib.sha256(artifact.read_bytes()).hexdigest(),
        "splitSha256": refs["splitSha256"], "dataPackHashes": refs["dataPackHashes"], "seed": seed, "startedAt": started, "endedAt": timestamp(),
        "durationMs": round((time.perf_counter() - timer) * 1000), "config": config, "parameters": {},
        "log": [{"at": started, "stage": "validate", "detail": "Combined the calibrated validation probabilities of M01–M03."}],
        "validationProbabilities": probabilities.tolist(),
    }
    save_json(destination / "M12.result.json", result)
    return result


def subprocess_fit(model, data, destination, seed, attempt, gate):
    command = [sys.executable, str(Path(__file__).resolve()), str(data), str(destination), model,
               "--seed", str(seed), "--attempt", str(attempt)]
    if gate:
        command.extend(["--fit-gate", gate])
    subprocess.run(command, check=True)
    return json.loads((destination / f"{model}.result.json").read_bytes())


def run(data, destination, models, seed, workers, attempt, proof, fit_gate=None):
    destination.mkdir(parents=True, exist_ok=True)
    results = {}
    regular = [model for model in models if model != "M12"]
    if len(regular) == 1:
        model = regular[0]
        results[model] = train_one(model, data, destination, attempt, seed, fit_gate)
    elif regular:
        with tempfile.TemporaryDirectory(prefix="vibration-training-") as scratch, ThreadPoolExecutor(max_workers=workers) as executor:
            gate = scratch if regular == BASE_IDS and workers >= len(BASE_IDS) else None
            futures = {executor.submit(subprocess_fit, key, data, destination, seed, attempt, gate): key for key in regular}
            for job in as_completed(futures):
                model = futures[job]
                results[model] = job.result()
                print(f"{model} · Macro F1 {results[model]['macroF1']:.6f}", flush=True)
    if "M12" in models:
        bases = [results.get(model) or json.loads((destination / f"{model}.result.json").read_bytes()) for model in BASE_IDS]
        results["M12"] = train_ensemble(data, destination, attempt, seed, bases)
    if proof:
        save_json(proof, results)
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("models", nargs="+", choices=MODEL_IDS)
    parser.add_argument("--seed", type=int, default=11)
    parser.add_argument("--workers", type=int, choices=(1, 2, 3), default=3)
    parser.add_argument("--attempt", type=int, default=1)
    parser.add_argument("--proof", type=Path)
    parser.add_argument("--fit-gate", type=Path, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if len(args.models) != len(set(args.models)):
        parser.error("Select each architecture once")
    run(args.data, args.destination, args.models, args.seed, args.workers, args.attempt, args.proof, args.fit_gate)

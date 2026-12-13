"""Publish a pinned cohort and learned native model artifacts to the Sites build."""
import argparse
import hashlib
import json
import shutil
from pathlib import Path

from train import MODEL_IDS, save_json


def publish(initial, release):
    manifest = json.loads((release / "input.json").read_bytes())
    models = {}
    for model_id in MODEL_IDS:
        result = json.loads((initial / f"{model_id}.result.json").read_bytes())
        if (result["modelId"] != model_id or result["seed"] != manifest["protocol"]["seed"]
                or result["splitSha256"] != manifest["splitSha256"]
                or result["dataPackHashes"] != manifest["dataPackHashes"]):
            raise ValueError(f"Wrong locked input for {model_id}")
        source = initial / result["artifact"]
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        if digest != result["artifactSha256"]:
            raise ValueError(f"Invalid artifact for {model_id}")
        filename = f"{model_id}-{digest[:16]}{source.suffix}"
        shutil.copyfile(source, release / filename)
        public = {key: result[key] for key in (
            "architecture", "input", "kind", "runtime", "config", "artifactSha256", "parameters",
        )}
        metrics = {key: result[key] for key in ("macroF1", "macroRecall", "accuracy", "trials", "confusion")}
        if "auroc" in result:
            metrics["auroc"] = result["auroc"]
        public.update({"file": filename, "nativeValidation": metrics})
        models[model_id] = public
    for info in manifest["validationInputs"].values():
        source = release / info["file"]
        if hashlib.sha256(source.read_bytes()).hexdigest() != info["sha256"]:
            raise ValueError(f"Invalid validation input {source}")
        filename = f"{source.stem}-{info['sha256'][:16]}{source.suffix}"
        source.rename(release / filename)
        info["file"] = filename
    manifest["id"] = "ottawa-v1-dev"
    manifest["models"] = models
    save_json(release / "release.json", manifest)
    (release / "input.json").unlink()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("initial", type=Path)
    parser.add_argument("release", type=Path)
    args = parser.parse_args()
    publish(args.initial, args.release)

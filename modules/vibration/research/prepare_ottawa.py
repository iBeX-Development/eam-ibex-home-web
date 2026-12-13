"""Create the versioned Ottawa development cohort and its held-out browser inputs."""
import argparse
import hashlib
import io
import json
import re
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from scipy import signal
from scipy.io import loadmat

ARCHIVE_SHA256 = "e268b2fa0479a9bfcf71db59f624304bbba4c30d5cf653d891a43cfe9b63024e"
LABELS = ["healthy", "inner", "outer"]
LABEL_CODES = {"H": 0, "I": 1, "O": 2}
PARTITIONS = {"A": "train", "B": "train", "C": "calibration", "D": "validation"}
CHANNEL = "Channel_1"
SAMPLE_RATE = 12_500
WINDOW = 4096
EXCERPTS = 12
SEED = 11

FEATURES = [
    "Mean", "RMS", "Standard deviation", "Peak-to-peak", "Absolute peak",
    "Crest factor", "Kurtosis", "Skewness", "Mean absolute value", "Zero crossings",
    "Spectral centroid", "Spectral spread", "Dominant frequency",
    "Band 0–400 Hz", "Band 400–1000 Hz", "Band 1000–2000 Hz",
    "Band 2000–4000 Hz", "Band 4000–6250 Hz",
]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def features(windows, sample_rate=SAMPLE_RATE):
    centered = windows - windows.mean(axis=-1, keepdims=True)
    sigma = centered.std(axis=-1).clip(1e-12)
    standardized = centered / sigma[..., None]
    absolute = np.abs(windows)
    rms = np.sqrt(np.mean(windows ** 2, axis=-1)).clip(1e-12)
    frequency = np.fft.rfftfreq(windows.shape[-1], 1 / sample_rate)
    power = np.abs(np.fft.rfft(centered * np.hanning(windows.shape[-1]), axis=-1)) ** 2
    fraction = power / power.sum(axis=-1, keepdims=True).clip(1e-20)
    centroid = np.sum(fraction * frequency, axis=-1)
    spread = np.sqrt(np.sum(fraction * (frequency - centroid[..., None]) ** 2, axis=-1))
    edges = [0, 400, 1000, 2000, 4000, sample_rate / 2 + 1]
    bands = [fraction[..., (frequency >= lo) & (frequency < hi)].sum(axis=-1)
             for lo, hi in zip(edges[:-1], edges[1:])]
    return np.stack([
        windows.mean(axis=-1), rms, sigma, np.ptp(windows, axis=-1), absolute.max(axis=-1),
        absolute.max(axis=-1) / rms, np.mean(standardized ** 4, axis=-1),
        np.mean(standardized ** 3, axis=-1), absolute.mean(axis=-1),
        ((centered[..., :-1] < 0) != (centered[..., 1:] < 0)).mean(axis=-1),
        centroid, spread, frequency[np.argmax(power, axis=-1)], *bands,
    ], axis=-1)


def compute_inputs(values):
    samples = signal.resample_poly(values, 1, 16)
    starts = np.linspace(SAMPLE_RATE // 2, len(samples) - SAMPLE_RATE // 2 - WINDOW, EXCERPTS, dtype=int)
    wave = np.stack([samples[first:first + WINDOW] for first in starts])
    _, _, stft = signal.stft(wave, fs=SAMPLE_RATE, nperseg=256, noverlap=192, padded=False, axis=-1)
    # Average neighboring frequency bins and use the first 64 time frames.
    spectrum = np.log1p(np.abs(stft[:, :128, :64]).reshape(-1, 64, 2, 64).mean(axis=2) * 1000)
    return {
        "features": features(wave),
        "wave": wave[:, None, :],
        "spectrogram": spectrum[:, None, :, :],
        "sequence": features(wave.reshape(-1, 8, WINDOW // 8)),
    }


def prepare(archive, workspace, publication):
    with archive.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != ARCHIVE_SHA256:
            raise ValueError("Ottawa v1 archive SHA-256 does not match the pinned release")
    partitions = {kind: [] for kind in PARTITIONS.values()}
    buckets = {kind: {} for kind in partitions}
    labels = {kind: [] for kind in partitions}
    with ZipFile(archive) as bundle:
        members = sorted(bundle.namelist())
        expected = {f"{label}-{speed}-{trial}.mat" for label in LABEL_CODES
                    for speed in PARTITIONS for trial in range(1, 4)}
        selected = {Path(name).name: name for name in members if re.fullmatch(r"[HIO]-[ABCD]-[123]\.mat", Path(name).name)}
        if set(selected) != expected or sum(Path(name).name in expected for name in members) != len(expected):
            raise ValueError("The archive does not contain exactly the 36 expected records")
        for name, member in sorted(selected.items()):
            label, speed, trial_id = Path(name).stem.split("-")
            partition = PARTITIONS[speed]
            raw = bundle.read(member)
            channel = np.asarray(loadmat(io.BytesIO(raw), variable_names=[CHANNEL])[CHANNEL]).reshape(-1)
            if len(channel) != 2_000_000 or not np.isfinite(channel).all():
                raise ValueError(f"Invalid channel in {name}")
            data = compute_inputs(channel.astype(np.float64))
            for key, value in data.items():
                buckets[partition].setdefault(key, []).append(value)
            labels[partition].extend([LABEL_CODES[label]] * EXCERPTS)
            partitions[partition].append({
                "id": Path(name).stem, "label": LABEL_CODES[label], "profile": speed,
                "trial": int(trial_id), "sourceSha256": sha(raw), "rows": EXCERPTS,
            })
            print(f"{name} -> {partition}", flush=True)
    matrices = {part: {key: np.concatenate(values) for key, values in table.items()} for part, table in buckets.items()}
    scaling = {}
    for key in ("wave", "spectrogram", "sequence"):
        training = matrices["train"][key]
        axes = (0, 1) if key == "sequence" else None
        mean, scale = training.mean(axis=axes), training.std(axis=axes).clip(1e-8)
        scaling[key] = {"mean": mean.tolist(), "scale": scale.tolist()}
        for matrix in matrices.values():
            matrix[key] = ((matrix[key] - mean) / scale).clip(-20, 20)
    workspace.mkdir(parents=True, exist_ok=True)
    publication.mkdir(parents=True, exist_ok=True)
    binary = {}
    data_hashes = {}
    for part, matrix in matrices.items():
        for key in matrix:
            matrix[key] = np.asarray(matrix[key], dtype="<f4")
        packed = workspace / f"{part}.npz"
        np.savez_compressed(packed, labels=np.asarray(labels[part], dtype=np.int64), **matrix)
        data_hashes[part] = sha(packed.read_bytes())
        if part == "validation":
            for key, data in matrix.items():
                payload = data.tobytes(order="C")
                filename = f"{key}.f32"
                (publication / filename).write_bytes(payload)
                binary[key] = {"file": filename, "sha256": sha(payload), "shape": list(data.shape)}
    split_hash = sha(json_bytes(partitions))
    dsp = {
        "id": "ottawa-ch1-12500-stft-v1",
        "originalSampleRate": 200_000, "sampleRate": SAMPLE_RATE,
        "resampling": "scipy.signal.resample_poly 1/16", "channel": CHANNEL,
        "windowSamples": WINDOW, "windowsPerTrial": EXCERPTS,
        "stft": {"window": "hann", "samples": 256, "overlap": 192},
        "features": FEATURES, "scaling": scaling,
    }
    dsp["sha256"] = sha(json_bytes(dsp))
    protocol = {
        "id": "ottawa-v13-development-1",
        "purpose": "integration",
        "seed": SEED,
        "cohort": {"train": ["A", "B"], "calibration": ["C"], "validation": ["D"]},
        "aggregation": "Mean probability or anomaly score within each original trial",
        "ranking": "Macro F1 for the shared three-class classification task",
    }
    protocol["sha256"] = sha(json_bytes(protocol))
    references = {
        "dataset": "Ottawa", "version": "1", "archiveSha256": ARCHIVE_SHA256,
        "citation": "Huang, Huan; Baddour, Natalie (2018), Bearing Vibration Data under Time-varying Rotational Speed Conditions, Mendeley Data, v1",
        "license": "CC BY 4.0", "url": "https://doi.org/10.17632/v43hmbwxpm.1",
        "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
        "scope": "Speed-profile holdout from the same laboratory rig. Independent specimen and field generalization are unverified.",
        "labelOrder": LABELS, "splitSha256": split_hash, "splits": partitions,
        "dsp": dsp, "protocol": protocol, "validationInputs": binary, "dataPackHashes": data_hashes,
    }
    (workspace / "input.json").write_bytes(json_bytes(references))
    (publication / "input.json").write_bytes(json_bytes(references))
    print(f"Pinned Ottawa v1 cohort: {split_hash}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("workspace", type=Path)
    parser.add_argument("publication", type=Path)
    args = parser.parse_args()
    prepare(args.archive, args.workspace, args.publication)

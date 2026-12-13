"""Convert a mapped measurement to a Sites import bundle with original bytes."""
import argparse
from contextlib import ExitStack
import csv
import hashlib
import io
import json
import math
import os
from pathlib import Path
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile

import numpy as np

MAX_BYTES = 128 * 1024 * 1024
MAX_FRAMES = 2_000_000
CHUNK = 16_384
FORMATS = {".tdms", ".h5", ".hdf5", ".he5", ".parquet", ".arrow", ".feather", ".mat", ".flac"}
UNITS = ("m/s²", "g", "mm/s", "m/s", "µm", "mm", "rpm", "°C", "A")


def digest(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def descend_mat(item, location):
    for component in location.strip("/").split("/"):
        if isinstance(item, dict):
            item = item[component]
        elif isinstance(item, (list, np.ndarray)) and component.isdecimal():
            item = item[int(component)]
        else:
            raise ValueError(f"Cannot resolve MAT variable {location}.")
    return item


def open_hdf5(handle, location):
    import h5py
    node = handle
    for name in location.strip("/").split("/"):
        if not isinstance(node.get(name, getlink=True), h5py.HardLink):
            raise ValueError(f"Use an internal numeric HDF5 dataset: {location}")
        node = node[name]
    if not isinstance(node, h5py.Dataset) or node.is_virtual or node.external:
        raise ValueError(f"An internal numeric HDF5 dataset is required: {location}")
    return node


def vector(data, name):
    if data.dtype.kind not in "fiu":
        raise ValueError(f"{name}: real numeric data required.")
    if data.ndim == 1:
        return len(data), lambda lo, hi: np.asarray(data[lo:hi])
    if data.ndim == 2 and min(data.shape) == 1:
        if data.shape[0] == 1:
            return data.shape[1], lambda lo, hi: np.asarray(data[0, lo:hi])
        return data.shape[0], lambda lo, hi: np.asarray(data[lo:hi, 0])
    raise ValueError(f"{name}: provide a one-dimensional channel or a column/row vector.")


def stream_vectors(vectors):
    lengths = {length for length, _ in vectors}
    if len(lengths) != 1:
        raise ValueError("Channels must share the same sample count and timebase.")
    count = lengths.pop()
    if not 1 <= count <= MAX_FRAMES:
        raise ValueError("Select between 1 and 2,000,000 frames.")
    for first in range(0, count, CHUNK):
        final = min(first + CHUNK, count)
        yield [read(first, final) for _, read in vectors]


def read_audio(source, args, stack):
    import soundfile as sf
    handle = stack.enter_context(sf.SoundFile(source))
    try:
        picks = [int(name) for name in args.channel]
    except ValueError as error:
        raise ValueError("FLAC channels use zero-based indices.") from error
    if not 1 <= len(handle) <= MAX_FRAMES or any(index < 0 or index >= handle.channels for index in picks):
        raise ValueError("FLAC channel or frame count out of range.")
    if args.time or args.kind != "waveform" or not args.calibration_ref or args.gain is None:
        raise ValueError("FLAC requires waveform, --gain and --calibration-ref. Time comes from the recording.")
    if args.fs is not None and not math.isclose(args.fs, handle.samplerate, rel_tol=0.02):
        raise ValueError("Declared sample rate conflicts with the FLAC header.")

    def blocks():
        for block in handle.blocks(CHUNK, dtype="float64", always_2d=True):
            yield [block[:, index] * args.gain + args.offset for index in picks]
    return handle.samplerate, blocks()


def read_columnar(source, names, stack):
    import pyarrow as pa
    if source.suffix.lower() == ".parquet":
        import pyarrow.parquet as pq
        handle = pq.ParquetFile(source)
        schema = handle.schema_arrow
        batches = handle.iter_batches(batch_size=CHUNK, columns=names)
    else:
        file = stack.enter_context(pa.memory_map(str(source), "r"))
        try:
            reader = pa.ipc.open_file(file)
        except pa.ArrowInvalid:
            file.seek(0)
            reader = pa.ipc.open_stream(file)
            batches = reader
        else:
            batches = (reader.get_batch(i) for i in range(reader.num_record_batches))
        schema = reader.schema
    for name in names:
        if name not in schema.names:
            raise ValueError(f"Unknown column: {name}")
        dtype = schema.field(name).type
        if not (pa.types.is_integer(dtype) or pa.types.is_floating(dtype)):
            raise ValueError(f"{name}: real numeric data required.")
    return ([batch.column(batch.schema.get_field_index(name)).to_numpy(zero_copy_only=False) for name in names] for batch in batches)


def open_vectors(source, args, stack):
    names = ([args.time] if args.time else []) + args.channel
    suffix = source.suffix.lower()
    if suffix == ".flac":
        return read_audio(source, args, stack)
    if suffix in (".parquet", ".arrow", ".feather"):
        return args.fs, read_columnar(source, names, stack)
    if suffix == ".tdms":
        from nptdms import TdmsFile
        handle = stack.enter_context(TdmsFile.open(source))
        channels = []
        for path in names:
            group, separator, name = path.strip("/").partition("/")
            if not separator:
                raise ValueError(f"Use GROUP/CHANNEL for TDMS: {path}")
            channels.append(handle[group][name])
        if not args.time:
            steps = [channel.properties.get("wf_increment") for channel in channels]
            offsets = [channel.properties.get("wf_start_offset") for channel in channels]
            times = [channel.properties.get("wf_start_time") for channel in channels]
            if len(set(steps)) != 1 or len(set(offsets)) != 1 or len(set(times)) != 1:
                raise ValueError("TDMS channels have different clocks. Export one timebase per bundle.")
            if steps[0] is not None:
                step = float(steps[0])
                if not math.isfinite(step) or step <= 0:
                    raise ValueError("TDMS waveform step is not positive.")
                rate = 1 / step
                if args.fs and not math.isclose(rate, args.fs, rel_tol=.02):
                    raise ValueError("Declared Fs conflicts with the TDMS metadata.")
            else:
                rate = args.fs
        else:
            rate = args.fs
        return rate, stream_vectors([
            (len(channel), lambda lo, hi, ch=channel: np.asarray(ch[lo:hi])) for channel in channels
        ])

    import h5py
    if h5py.is_hdf5(source):
        handle = stack.enter_context(h5py.File(source, "r"))
        data = [open_hdf5(handle, name) for name in names]
    elif suffix == ".mat":
        from scipy.io import loadmat
        document = loadmat(source, simplify_cells=True, verify_compressed_data_integrity=True)
        data = [np.asarray(descend_mat(document, name)) for name in names]
    else:
        raise ValueError("The source is not a recognized HDF5 file.")
    return args.fs, stream_vectors([vector(values, name) for values, name in zip(data, names)])


def convert(args):
    source, output = args.source, args.output
    if not source.is_file() or source.suffix.lower() not in FORMATS or not 0 < source.stat().st_size <= MAX_BYTES:
        raise ValueError("Choose a supported nonempty source up to 128 MiB.")
    if (output.suffix.lower() != ".zip" or output.exists() or source.resolve() == output.resolve()):
        raise ValueError("Choose a new .zip output path.")
    if not 1 <= len(args.channel) <= 8 or len(set(args.channel)) != len(args.channel) or args.time in args.channel:
        raise ValueError("Provide 1–8 distinct signal channels and a separate time/frequency column.")
    if args.kind != "waveform" and not args.time:
        raise ValueError("Spectrum, PSD and trend require --time to identify their x-axis column.")
    if args.kind == "spectrum" and not args.amplitude_scale:
        raise ValueError("Spectra require peak, RMS or peak-to-peak scale.")
    if args.fs is not None and not (0.05 <= args.fs <= 1_000_000):
        raise ValueError("Fs out of range.")
    if args.gain is not None and (not math.isfinite(args.gain) or args.gain == 0 or not math.isfinite(args.offset)):
        raise ValueError("Calibration gain and offset must be finite, and gain must be nonzero.")
    if args.gain is not None and source.suffix.lower() != ".flac":
        raise ValueError("--gain applies only to FLAC. Other inputs must supply physical signal values.")
    if not all(c.isprintable() and c not in "/\\:" for c in source.name):
        raise ValueError("The source filename contains an unsupported character.")

    source_hash = digest(source)
    temp = tempfile.NamedTemporaryFile(prefix="vibration-", suffix=".zip", dir=output.parent, delete=False)
    temp.close()
    try:
        with ExitStack() as stack, ZipFile(temp.name, "w", ZIP_DEFLATED, compresslevel=4) as bundle:
            rate, blocks = open_vectors(source, args, stack)
            if not args.time and not rate:
                raise ValueError("Specify --fs when the file lacks a verified timebase.")
            original = "source/" + source.name
            count = 0
            headers = ([args.time_name] if args.time else []) + [
                name.replace("\n", " ") + f" ({args.unit})" for name in args.channel
            ]
            with bundle.open("measurement.csv", "w") as member:
                with io.TextIOWrapper(member, encoding="utf-8", newline="") as writer:
                    csv_writer = csv.writer(writer)
                    csv_writer.writerow(headers)
                    for block in blocks:
                        if not all(values.dtype.kind in "fiu" and np.all(np.isfinite(values)) for values in block):
                            raise ValueError("Input contains empty or nonnumeric samples.")
                        count += len(block[0])
                        if count > MAX_FRAMES:
                            raise ValueError("The selected channels exceed 2,000,000 frames.")
                        csv_writer.writerows(zip(*[values.tolist() for values in block]))
            if count < (16 if args.kind == "waveform" else 1):
                raise ValueError("The input has too few samples.")
            with source.open("rb") as raw, bundle.open(original, "w") as member:
                observed = hashlib.sha256()
                while block := raw.read(1 << 20):
                    observed.update(block)
                    member.write(block)
                if observed.hexdigest() != source_hash:
                    raise ValueError("The original file was modified during conversion.")
            converted = bundle.getinfo("measurement.csv")
            if converted.file_size > MAX_BYTES or converted.file_size + source.stat().st_size > 255 * 1024 * 1024:
                raise ValueError("The resulting import bundle is too large. Export a shorter range.")
            with bundle.open("measurement.csv") as member:
                converted_hash = hashlib.file_digest(member, "sha256").hexdigest()
            channels = [
                {"column": i+bool(args.time), "unit": args.unit, "name": name}
                for i, name in enumerate(args.channel)
            ]
            bundle.writestr("import-manifest.json", json.dumps({
                "schemaVersion": 1, "files": [
                    {"path": original, "sha256": source_hash, "role": "provenance"},
                    {"path": "measurement.csv", "sha256": converted_hash, "sourcePath": original,
                     "layout": "csv_simple", "kind": args.kind, "timeColumn": 0 if args.time else None,
                     "timeUnit": args.time_unit, "frequencyUnit": args.frequency_unit, "declaredRateHz": rate,
                     "amplitudeScale": args.amplitude_scale, "calibrationRef": args.calibration_ref, "channels": channels},
                ],
            }, ensure_ascii=False))
        if Path(temp.name).stat().st_size > MAX_BYTES or Path(temp.name).stat().st_size + converted.file_size + source.stat().st_size > 256 * 1024 * 1024:
            raise ValueError("The compressed ZIP exceeds the Sites 128 MiB per-file limit.")
        os.link(temp.name, output)
    finally:
        Path(temp.name).unlink(missing_ok=True)
    print(f"{output}: {count} frames, source SHA-256 {source_hash}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--channel", action="append", required=True)
    parser.add_argument("--unit", choices=UNITS, required=True)
    parser.add_argument("--time")
    parser.add_argument("--fs", type=float)
    parser.add_argument("--time-unit", choices=("s", "ms"), default="s")
    parser.add_argument("--frequency-unit", choices=("Hz", "kHz"), default="Hz")
    parser.add_argument("--kind", choices=("waveform", "trend", "spectrum", "psd"), default="waveform")
    parser.add_argument("--amplitude-scale", choices=("peak", "RMS", "peak-to-peak"))
    parser.add_argument("--gain", type=float)
    parser.add_argument("--offset", type=float, default=0.)
    parser.add_argument("--calibration-ref")
    args = parser.parse_args()
    args.time_name = "Frequency" if args.kind in ("spectrum", "psd") else "Time"
    try:
        convert(args)
    except (OSError, ValueError, KeyError, IndexError, ImportError) as error:
        parser.exit(2, str(error) + "\n")


if __name__ == "__main__":
    main()

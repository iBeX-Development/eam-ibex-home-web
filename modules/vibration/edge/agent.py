"""iBeX edge collector. One spool per registered device. Python 3.10+."""
import argparse
import base64
import datetime as dt
import hashlib
import http.client
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import struct
import sys
import time
import uuid
from urllib.parse import urlsplit


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds")


def canonical(value):
    return json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":"))


def field(packet, name, value):
    head, _, tail = name.partition(".")
    if head in ("velocity_rms_mm_s", "acceleration_rms_m_s2", "acceleration_peak_m_s2") and tail in ("x", "y", "z"):
        packet.setdefault(head, {})[tail] = value
    elif name in ("temperature_c", "rpm"):
        packet[name] = value
    else:
        raise ValueError("Unsupported metric: " + name)


def map_packet(config, payload):
    """Use an existing canonical packet or a configured decoded gateway field map."""
    expected = config["device_id"]
    if not isinstance(payload, dict):
        raise ValueError("Expected a JSON object")
    for key in ("devEUI", "devEui", "device_id"):
        if key in payload and payload[key] != expected:
            raise ValueError("Foreign device ID")
    if payload.get("gateway_id", config["gateway_id"]) != config["gateway_id"]:
        raise ValueError("Foreign gateway")
    if "devEUI" in payload or "devEui" in payload:
        decoded = next((payload[k] for k in ("object", "decoded", "decoded_payload") if isinstance(payload.get(k), dict)), None)
        if decoded is None:
            raise ValueError("Decode the LoRaWAN frame at the gateway first")
        if decoded.get("device_id", expected) != expected or decoded.get("gateway_id", config["gateway_id"]) != config["gateway_id"]:
            raise ValueError("Conflicting decoded device or gateway")
        if "tenant_id" in decoded or "workspace_id" in decoded or "tenant_id" in payload or "workspace_id" in payload:
            raise ValueError("Tenant routing cannot be supplied by the gateway")
        if config.get("fields"):
            packet = {}
            for metric, rule in config["fields"].items():
                value = decoded[rule["name"]]
                if isinstance(value, bool):
                    raise ValueError("Expected a numeric measurement")
                converted = float(value) * float(rule["scale"]) + float(rule.get("offset", 0))
                if not math.isfinite(converted):
                    raise ValueError("Non-finite measurement")
                field(packet, metric, converted)
        else:
            packet = dict(decoded)
        for key in ("measured_at", "message_id", "session_id", "quality", "load", "operating_mode", "band_hz", "calibration_ref", "rpm_source", "event_id", "phase", "sequence"):
            if key in decoded or key in payload:
                packet[key] = decoded.get(key, payload.get(key))
        counter = payload.get("fCnt", payload.get("fCntUp"))
        if counter is not None:
            packet["sequence"] = counter
        packet["device_id"] = expected
        # A frame counter can restart after a join. Require a stable time or session.
        if not packet.get("message_id") and counter is not None and packet.get("measured_at"):
            packet["message_id"] = "up-" + hashlib.sha256(canonical([packet["measured_at"], counter]).encode()).hexdigest()[:32]
    else:
        packet = dict(payload)
    if packet.get("device_id") != expected or not packet.get("message_id") or not packet.get("measured_at"):
        raise ValueError("Missing device_id, message_id or measured_at")
    packet["gateway_id"] = config["gateway_id"]
    return packet


def database(path, config):
    con = sqlite3.connect(path, timeout=20)
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA synchronous=FULL")
    con.executescript("""
    CREATE TABLE IF NOT EXISTS binding (k INTEGER PRIMARY KEY, device TEXT, gateway TEXT);
    CREATE TABLE IF NOT EXISTS outbox (
      id INTEGER PRIMARY KEY, message TEXT UNIQUE NOT NULL, payload TEXT NOT NULL,
      issue TEXT, tries INTEGER DEFAULT 0, retry_at REAL DEFAULT 0
    );
    """)
    bound = config["device_id"], config["gateway_id"]
    with con:
        con.execute("INSERT OR IGNORE INTO binding VALUES (1,?,?)", bound)
        if con.execute("SELECT device,gateway FROM binding WHERE k=1").fetchone() != bound:
            raise ValueError("Use a separate spool for each device and gateway")
    return con


def enqueue(con, config, obj):
    p = map_packet(config, obj)
    value = canonical(p)
    if len(value) > 4490000:
        raise ValueError("Packet exceeds upload limit")
    ident = canonical([p.get("session_id"), p["message_id"]])
    with con:
        con.execute("INSERT OR IGNORE INTO outbox(message,payload) VALUES (?,?)", (ident, value))
        if con.execute("SELECT payload FROM outbox WHERE message=?", (ident,)).fetchone()[0] != value:
            raise ValueError("Duplicate ID with different content. Original retained.")


def send(config, payload):
    endpoint = urlsplit(config["url"])
    if (endpoint.scheme != "https" or not endpoint.hostname or endpoint.username or endpoint.password
            or endpoint.query or endpoint.fragment or endpoint.path != "/vibration/api/iot/v1/uplinks"):
        raise ValueError("Set the HTTPS iBeX receiver URL")
    token = os.environ.get("IBEX_DEVICE_KEY", "")
    if not re.fullmatch(r"viot_[0-9a-f]{64}", token):
        raise ValueError("Set IBEX_DEVICE_KEY")
    # Explicit connection prevents credential forwarding to a login redirect.
    con = http.client.HTTPSConnection(endpoint.hostname, endpoint.port, timeout=35)
    try:
        con.request("POST", endpoint.path, payload.encode(), {
            "Authorization": "Bearer " + token, "Content-Type": "application/json"
        })
        reply = con.getresponse()
        data = reply.read(8192)
        try:
            obj = json.loads(data)
        except ValueError:
            obj = {}
        return reply.status, obj if isinstance(obj, dict) else {}
    finally:
        con.close()


def flush(con, config, transport=send, force=False):
    sql = "SELECT id,payload,tries FROM outbox WHERE issue IS NULL"
    if not force:
        sql += " AND retry_at<=?"
    for row, payload, tries in con.execute(sql + " ORDER BY id LIMIT 100", () if force else (time.time(),)):
        try:
            status, result = transport(config, payload)
        except (OSError, http.client.HTTPException):
            status, result = 0, {}
        with con:
            if status in (200, 201) and result.get("accepted") is True and result.get("id"):
                con.execute("DELETE FROM outbox WHERE id=?", (row,))
            elif status in (400, 409, 413, 415, 422):
                issue = str(result.get("code", status))[:64]
                con.execute("UPDATE outbox SET issue=? WHERE id=?", (issue, row))
                print("Held for review", row, issue, file=sys.stderr)
            else:
                wait = min(300, 2 ** min(tries+1, 9))
                con.execute("UPDATE outbox SET retry_at=?,tries=tries+1 WHERE id=?", (time.time()+wait, row))
                print("No storage receipt. Still queued.", row, status, file=sys.stderr)
                break


def export(con, prefix, held=False):
    query = "SELECT payload FROM outbox WHERE issue IS " + ("NOT NULL" if held else "NULL") + " ORDER BY id"
    handle = None
    count = size = page = 0
    try:
        for payload, in con.execute(query):
            if handle is None or count >= 1000 or size + len(payload) + 1 > 30*1024**2:
                if handle:
                    handle.close()
                page += 1
                handle = open(str(prefix) + "-%03d.jsonl" % page, "x", encoding="utf-8", newline="\n")
                size = count = 0
            handle.write(payload + "\n")
            size += len(payload) + 1
            count += 1
    finally:
        if handle:
            handle.close()
    print("Exported files:", page, "Queue retained.")


def trend(config):
    return {k: config[k] for k in ("device_id", "gateway_id")} | {"measured_at": now(), "message_id": uuid.uuid4().hex, "quality":"unverified"}


def capture(config, raw, fmt, fs, gain, unit, measured_at, message_id):
    width = {"i16le": 6, "f32le": 12}[fmt]
    if len(raw) % width or not 16 <= len(raw)//width <= 262144 or fs <= 0 or gain <= 0:
        raise ValueError("Check interleaved XYZ frames, gain and rate")
    return trend(config) | {
        "message_id": message_id, "measured_at": measured_at, "kind":"waveform",
        "waveform":{"format":fmt, "unit":unit, "fs_hz":fs, "gain":gain, "frames":len(raw)//width,
                    "sha256":hashlib.sha256(raw).hexdigest(), "data_base64":base64.b64encode(raw).decode()}
    }


def mirror(con, target):
    # A new file starts from all outstanding rows. Never truncate an existing export.
    cursor=0
    with open(target,"x",encoding="utf-8",newline="\n") as stream:
        while True:
            for row, payload in con.execute("SELECT id,payload FROM outbox WHERE issue IS NULL AND id>? ORDER BY id LIMIT 100",(cursor,)):
                stream.write(payload+"\n")
                cursor=row
            stream.flush()
            time.sleep(2)


def demo(target):
    config = {"device_id":"DEMO-01","gateway_id":"GW-DEMO"}
    start = dt.datetime(2026,1,1,tzinfo=dt.timezone.utc)
    with open(target, "x", encoding="utf-8") as out:
        for i in range(24):
            p = trend(config) | {"message_id":"example-"+str(i), "sequence":i,
                "measured_at": (start+dt.timedelta(minutes=i)).isoformat(),
                "velocity_rms_mm_s":{"x":round(1+.15*math.sin(i),3),"y":round(1.2+i/20,2),"z":3.2 if i==15 else 1.4},
                "temperature_c":32+i/4,"operating_mode":"SYNTHETIC"}
            out.write(canonical(p)+"\n")
        raw = b"".join(struct.pack("<hhh",*(round(2000*math.sin(2*math.pi*k*i/2048)) for k in (50,100,150))) for i in range(4096))
        p = capture(config,raw,"i16le",2048,0.001,"m/s²",(start+dt.timedelta(minutes=24)).isoformat(),"example-wave")
        out.write(canonical(p | {"operating_mode":"SYNTHETIC"})+"\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config",default="config.json")
    commands = parser.add_subparsers(dest="action",required=True)
    commands.add_parser("demo").add_argument("file")
    commands.add_parser("enqueue").add_argument("file")
    commands.add_parser("flush")
    commands.add_parser("status")
    commands.add_parser("mirror").add_argument("file")
    commands.add_parser("run")
    commands.add_parser("collect")
    ex=commands.add_parser("export")
    ex.add_argument("prefix")
    ex.add_argument("--held",action="store_true")
    wave=commands.add_parser("wave")
    wave.add_argument("file")
    for name in ("time","id","unit","format","gain","rate"):
        wave.add_argument("--"+name,required=True,type=float if name in ("gain","rate") else str)
    args=parser.parse_args()
    if args.action=="demo":
        return demo(args.file)
    config=json.loads(Path(args.config).read_text(encoding="utf-8-sig"))
    con=database(config["spool"],config)
    if args.action=="enqueue":
        source=Path(args.file).read_text(encoding="utf-8-sig")
        try:
            value=json.loads(source)
            packets=value if isinstance(value,list) else [value]
        except ValueError:
            packets=(json.loads(line) for line in source.splitlines() if line.strip())
        for value in packets:
            enqueue(con,config,value)
    elif args.action=="wave":
        enqueue(con,config,capture(config,Path(args.file).read_bytes(),args.format,args.rate,args.gain,args.unit,args.time,args.id))
    elif args.action=="export":
        export(con,args.prefix,args.held)
    elif args.action=="flush":
        flush(con,config,force=True)
    elif args.action=="mirror":
        mirror(con,args.file)
    elif args.action=="run":
        while True:
            flush(con,config)
            time.sleep(2)
    elif args.action=="collect":
        from adapters import collect
        collect(config,lambda p: enqueue(con,config,p),lambda: trend(config))
    print("Pending, held:",con.execute("SELECT count(*),count(issue) FROM outbox").fetchone())
    con.close()


if __name__=="__main__":
    main()

"""Regenerate the additive v2 reference data from iBeX_Mining_Data.zip."""
from collections import defaultdict
from hashlib import sha256
from pathlib import Path
import json
import sys
import zipfile

root = Path(__file__).resolve().parents[1] / "src" / "preview" / "mining"
with zipfile.ZipFile(sys.argv[1]) as z:
    data = json.loads(z.read("catalogue.json"))
base = (root / "catalogue-v1.json").read_bytes()
assert data["scope"]["sha256"] == sha256(base).hexdigest(), "Wrong baseline"
original = {m["id"]: m for m in json.loads(base)["models"]}
rows = {i["id"]: i for i in data["items"]}
assert len(rows) == len(data["items"]) == 615 and original.keys() <= rows.keys()
assert all(all(rows[k][f] == m[f] for f in ("manufacturer","model","group","specs")) for k, m in original.items())
out = root / "data"
out.mkdir(exist_ok=True)
def dump(name, obj):
    # One record per line limits diffs on subsequent releases.
    serial = lambda x: json.dumps(x, ensure_ascii=False, separators=(",",":"), allow_nan=False)
    if isinstance(obj, list):
        text = "[\n" + ",\n".join(map(serial, obj)) + "\n]"
    else:
        text = "{\n" + ",\n".join(serial(k)+":"+serial(v) for k,v in obj.items()) + "\n}"
    (out / (name+".json")).write_text(text+"\n",encoding="utf-8")

sources = {s["code"]: {k:s[k] for k in ("publisher","title","url","format","kind","date","host","groups","values")} for s in data["sources"]}
assert len(sources)==126 and all(x["url"].startswith("https://") for x in sources.values())
dump("sources", sources)
dump("ratios", {name:data[name] for name in ("nord","sew")})
issues = {r["id"]: r for r in data["review"]}
assert len(issues)==len(data["review"])==31
facts = defaultdict(list)
for e in data["evidence"]:
    assert e["id"] in rows and e["src"] in sources
    facts[e["id"]].append(e)
assert sum(map(len,facts.values()))==5864
fields = list(dict.fromkeys(e["field"] for e in data["evidence"]))
en = (root/"fields-en.txt").read_text(encoding="utf-8").strip().splitlines()
labels = dict(zip(fields,[k for line in en for k in line.split("|")],strict=True))
dump("fields",labels)
bygroup = defaultdict(dict)
directory = {}
extra = []
for key,item in rows.items():
    add = item["pool"]=="add"
    assert add == (key not in original) and len(facts[key])==item["nfacts"]>0
    if add:
        extra.append({k:item[k] for k in ("id","manufacturer","model","group","sourceId","kind","specs","subtype")})
    bearings = []
    drives = []
    if key in issues:
        assert issues[key]["src"] in item["sources"]
    for e in facts[key]:
        field = e["field"]
        if item["bearing_evidence"] and field in ("DE стандарт","NDE стандарт","DE сонголт 037","NDE холхивч","Бөмбөлгөн холхивчны лавлах код") and e["value"]!="Захиалгаар":
            bearings.append({"end":field.split()[0] if field.startswith(("DE ","NDE ")) else "", "code":e["value"], "optional":field=="DE сонголт 037","src":e["src"]})
        if field in ["Дизель","Дизель хөдөлгүүр","Хөдөлгүүр","Альтернатор","Редуктор","Зүтгүүрийн генератор","Зүтгүүрийн мотор","Цахилгаан мотор","Генератор"]:
            drives.append(str(e["value"]))
    info = dict(sources=item["sources"],count=item["nfacts"],rpmCount=item["rpm_evidence"])
    if add:
        info["proposal"]=True
    if key in issues:
        info["review"]=issues[key]
    if bearings:
        info["bearings"]=list({(x['end'],x['code'],x['optional'],x['src']):x for x in bearings}.values())
    if drives:
        info["drives"]=list(dict.fromkeys(drives))
    directory[key]=info
    bygroup[item["group"]][key]=[[e[k] for k in ("src","line","locator","field","value","unit","condition","grade")] for e in facts[key]]

assert sum("bearings" in r for r in directory.values())==99
dump("additions",extra)
dump("directory",directory)
for group,values in bygroup.items():
    dump(group,values)
print(len(rows),len(extra),len(sources),len(fields),len(bygroup))

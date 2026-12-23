"""Build the selected BlueWing rules from pinned text sources, without network access."""
import hashlib
import ipaddress
import json
import re
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOCK = json.loads((HERE / "release-inputs.json").read_bytes())
SELECT = json.loads((HERE / "rule-selection.json").read_bytes())
INPUTS = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "ruleSnapshots"
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / "rebuilt"
OUT.mkdir(exist_ok=True)
counts = {}


def checked(name):
    path = INPUTS / name
    if hashlib.sha256(path.read_bytes()).hexdigest() != LOCK["inputs"][name]["sha256"]:
        raise ValueError("Unexpected input: " + name)
    return path


def save(name, rule):
    content = (json.dumps({"version": 2, "rules": [rule]}, ensure_ascii=False, indent=2) + "\n").encode()
    pin = LOCK["rules"]["bin/rules/" + name + ".srs"]
    if hashlib.sha256(content).hexdigest() != pin["jsonSha256"]:
        raise ValueError("Rule reconstruction differs: " + name)
    (OUT / (name + ".json")).write_bytes(content)
    counts[name] = sum(len(v) if isinstance(v, list) else 1 for v in rule.values())


def networks(rows):
    addresses = [ipaddress.ip_network(row) for row in rows if row]
    return {"ip_cidr": [str(net) for v in (4, 6) for net in
                        ipaddress.collapse_addresses(ip for ip in addresses if ip.version == v)]}


ipv4 = checked("cn-1-china.txt").read_text(encoding="utf8").splitlines()
ipv6 = checked("cn-1-china6.txt").read_text(encoding="utf8").splitlines()
save("geoip-cn", networks(ipv4 + ipv6))
with zipfile.ZipFile(checked("geo-private.zip")) as archive:
    source, = [n for n in archive.namelist() if n.endswith("/plugin/special/private.go")]
    private = re.findall(r'^\s*"([.:\da-f]+/\d+)",', archive.read(source).decode(), re.M)
    save("geoip-private", networks(private))

# Line numbers select the existing subset, without copying a second list of domains.
ads = {"domain": [], "domain_suffix": [], "domain_regex": []}
with zipfile.ZipFile(checked("v2fly-community.zip")) as archive:
    files = {p.split("/data/")[-1]: p for p in archive.namelist() if "/data/" in p}
    for name, indices in SELECT["ads"].items():
        rows = archive.read(files[name]).decode().splitlines()
        for index in indices:
            value = rows[index - 1].split("#")[0].strip().split(" @")[0]
            kind, entry = value.split(":", 1) if ":" in value else ("domain", value)
            ads[{"full": "domain", "domain": "domain_suffix", "regexp": "domain_regex"}[kind]].append(entry)
for key in ads:
    ads[key].sort()
ads["domain_regex"], = ads["domain_regex"]
save("geosite-category-ads-all", ads)

# Reference only. The upstream ChinaMax text is deliberately not redistributed.
if (INPUTS / "geo-ChinaMax.txt").exists():
    cn = checked("geo-ChinaMax.txt").read_text(encoding="utf8").splitlines()
    excluded = set(SELECT["cnExcluded"])
    suffixes = {x[1:] for i, x in enumerate(cn, 1) if x.startswith(".") and i not in excluded}
    save("geosite-cn", {"domain_suffix": sorted(suffixes.union(SELECT["cnExtra"]))})

print(json.dumps(counts))

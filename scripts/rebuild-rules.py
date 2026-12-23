"""Build the selected BlueWing rules from pinned text sources, without network access."""
import hashlib
import ipaddress
import json
import re
import sys
import zipfile
from pathlib import Path
from collections import defaultdict
from functools import lru_cache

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

def community_cn(archive, files):
    """Resolve data/cn, including affiliations and attribute filters, before pruning."""
    entries, includes = defaultdict(set), defaultdict(list)
    for name, member in files.items():
        for raw in archive.read(member).decode("utf8").splitlines():
            fields = raw.partition("#")[0].split()
            if not fields:
                continue
            kind, value = fields[0].split(":", 1) if ":" in fields[0] else ("domain", fields[0])
            kind = kind.lower()
            attrs = {f[1:].lower() for f in fields[1:] if f.startswith("@")}
            if kind == "include":
                required = {a for a in attrs if not a.startswith("-")}
                forbidden = {a[1:] for a in attrs if a.startswith("-")}
                includes[name.lower()].append((value.lower(), required, forbidden))
                continue
            if kind != "regexp":
                value = value.lower()
            item = (kind, value, frozenset(attrs))
            entries[name.lower()].add(item)
            for field in fields[1:]:
                if field.startswith("&"):
                    entries[field[1:].lower()].add(item)

    @lru_cache(None)
    def expand(name):
        if name not in entries and name not in includes:
            raise ValueError("Unknown included list: " + name)
        rows = entries[name].copy()
        for other, required, forbidden in includes[name]:
            rows.update(row for row in expand(other)
                        if required <= row[2] and not forbidden & row[2])
        return rows

    # cn has no attribute selector. A parent suffix covers the entire subtree.
    grouped = defaultdict(set)
    for kind, value, _ in expand("cn"):
        if kind not in ("full", "domain", "keyword", "regexp"):
            raise ValueError("Unsupported v2fly rule: " + kind)
        grouped[kind].add(value)

    def covered(value, include_self):
        parts = value.split(".")
        return any(".".join(parts[i:]) in grouped["domain"]
                   for i in range(0 if include_self else 1, len(parts)))

    rule = {
        "domain": sorted(d for d in grouped["full"] if not covered(d, True)),
        "domain_suffix": sorted(d for d in grouped["domain"] if not covered(d, False)),
        "domain_keyword": sorted(grouped["keyword"]),
        "domain_regex": sorted(grouped["regexp"]),
    }
    return {k: v for k, v in rule.items() if v}


# Line numbers select the existing subset, without copying a second list of domains.
ads = {"domain": [], "domain_suffix": [], "domain_regex": []}
with zipfile.ZipFile(checked("v2fly-community.zip")) as archive:
    files = {p.split("/data/")[-1]: p for p in archive.namelist() if "/data/" in p}
    save("geosite-cn", community_cn(archive, files))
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

print(json.dumps(counts))

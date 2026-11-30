"""Extract every Spring MVC endpoint with its declared access policy from BE sources.

Usage: python e2e-real/tenancy/extract-be-endpoints.py <BE src/main/java> e2e-real/tenancy/be-endpoints.json
"""
import json
import re
import sys
from pathlib import Path

root = Path(sys.argv[1])
out = Path(sys.argv[2])

MAP = re.compile(r"@(Get|Post|Put|Patch|Delete|Request)Mapping\s*(\((.*?)\))?\s*$", re.S)
ANNOT_START = re.compile(r"^\s*@(Get|Post|Put|Patch|Delete|Request)Mapping\b")


CONSTANTS: dict = {}


def strings(arg: str):
    for name, value in CONSTANTS.items():
        arg = re.sub(rf"(?<![\w\"]){name}(?![\w\"])", f'"{value}"', arg or "")
    arg = re.sub(r'"\s*\+\s*"', "", arg or "")
    if not arg:
        return [""]
    m = re.search(r"(?:value|path)\s*=\s*\{([^}]*)\}", arg) or re.search(r"(?:value|path)\s*=\s*(\"[^\"]*\")", arg)
    if m:
        return re.findall(r"\"([^\"]*)\"", m.group(1)) or [""]
    if arg.strip().startswith("{"):
        return re.findall(r"\"([^\"]*)\"", arg) or [""]
    first = re.match(r"\s*\"([^\"]*)\"", arg)
    if first:
        return [first.group(1)]
    return [""]


def method_of(kind: str, arg: str):
    if kind != "Request":
        return [kind.upper()]
    ms = re.findall(r"RequestMethod\.(\w+)", arg or "")
    return ms or ["ANY"]


def collect_annotation(lines, i):
    """Return full annotation text starting at line i (handles multi-line parens)."""
    text = lines[i].strip()
    depth = text.count("(") - text.count(")")
    j = i
    while depth > 0 and j + 1 < len(lines):
        j += 1
        text += " " + lines[j].strip()
        depth = text.count("(") - text.count(")")
    return text, j


rows = []
for f in sorted(root.rglob("*.java")):
    src = f.read_text(encoding="utf-8")
    if "@RestController" not in src and "@Controller" not in src:
        continue
    lines = src.splitlines()
    CONSTANTS.clear()
    CONSTANTS.update(dict(re.findall(r"static\s+final\s+String\s+(\w+)\s*=\s*\"([^\"]*)\"\s*;", src)))
    cls_idx = next(i for i, l in enumerate(lines) if re.search(r"\b(class|interface)\s+\w+", l))
    header = "\n".join(lines[:cls_idx + 1])
    cls_prefixes = [""]
    m = re.search(r"@RequestMapping\s*\((.*?)\)\s*\n", header, re.S)
    if m:
        cls_prefixes = strings(m.group(1))
    cls_access = re.search(r"@RequiresAccess\(\s*(?:AccessPermission\.)?(\w+)\s*\)", header)
    cls_roles = re.search(r"@RequiresOperatorRole\(\s*\{?([^)}]*)\}?\s*\)", header)
    cls_profile = re.search(r"@Profile\(\s*\"([^\"]*)\"", header)
    pending = []
    i = cls_idx + 1
    while i < len(lines):
        line = lines[i]
        if line.strip().startswith("@"):
            text, j = collect_annotation(lines, i)
            pending.append(text)
            i = j + 1
            continue
        if re.search(r"\b(public|protected|private)?\s*[\w<>\[\], ?]+\s+(\w+)\s*\(", line) and pending:
            name_m = re.search(r"(\w+)\s*\(", line)
            mapping = [p for p in pending if ANNOT_START.match(p)]
            if mapping:
                ann = mapping[0]
                mm = re.match(r"@(\w+)Mapping\s*(?:\((.*)\))?", ann)
                kind, arg = mm.group(1), mm.group(2) or ""
                access = None
                roles = None
                for p in pending:
                    a = re.match(r"@RequiresAccess\(\s*(?:AccessPermission\.)?(\w+)\s*\)", p)
                    if a:
                        access = a.group(1)
                    r = re.match(r"@RequiresOperatorRole\(\s*\{?([^)}]*)\}?\s*\)", p)
                    if r:
                        roles = r.group(1)
                if access is None and cls_access:
                    access = cls_access.group(1) + " (class)"
                if roles is None and cls_roles:
                    roles = cls_roles.group(1) + " (class)"
                for prefix in cls_prefixes:
                    for sub in strings(arg):
                        for http in method_of(kind, arg):
                            path = (prefix + sub) or "/"
                            rows.append({
                                "method": http,
                                "path": path,
                                "controller": f.stem,
                                "handler": name_m.group(1) if name_m else "?",
                                "access": access or "NONE(default-deny)",
                                "operatorRoles": re.sub(r"OperatorRole\.", "", roles).replace(" ", "") if roles else "",
                                "profile": cls_profile.group(1) if cls_profile else "",
                                "file": str(f.relative_to(root)).replace("\\", "/"),
                            })
            pending = []
        elif line.strip() and not line.strip().startswith("//"):
            pending = [] if not line.strip().startswith("@") else pending
        i += 1

out.write_text(json.dumps(rows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
from collections import Counter
print(len(rows), "endpoints;", Counter(r["access"].split(" ")[0] for r in rows))

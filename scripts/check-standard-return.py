"""Compare a disposable full return and its manifest without extracting arbitrary paths."""
import base64
import csv
import io
import json
import os
import sys
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

def check(ok):
    if not ok:
        raise ValueError("Synthetic return mismatch")

def strings(node):
    return "".join(part.text or "" for part in node.iterfind(".//{*}t"))

def read_volume(raw, headers, recovery=None):
    with ZipFile(io.BytesIO(raw)) as book:
        sheets = ET.fromstring(book.read("xl/workbook.xml")).findall(".//{*}sheet")
        check([sheet.get("name") for sheet in sheets] == list(headers))
        shared = []
        if "xl/sharedStrings.xml" in book.namelist():
            shared = [strings(node) for node in ET.fromstring(book.read("xl/sharedStrings.xml"))]
        def value(cell):
            if cell.get("t") == "s":
                return shared[int(cell.findtext("{*}v"))]
            if cell.get("t") == "inlineStr":
                return strings(cell)
            return cell.findtext("{*}v")
        results = []
        for n, title in enumerate(headers, 1):
            root = ET.fromstring(book.read(f"xl/worksheets/sheet{n}.xml"))
            check(root.find(".//{*}f") is None)
            rows = root.findall(".//{*}row")
            actual=[value(c) for c in rows[0].findall("{*}c")]
            required=headers[title]
            if recovery is not None:
                marked=["회수V2"+required[0], *required[1:]]
                check(actual==marked or actual==required)
                recovery.add(actual==marked)
                check(len(recovery)==1)
            else:
                check(actual==required)
            records = []
            for row in rows[1:]:
                cells = row.findall("{*}c")
                check(len(cells) >= 2 and cells[0].get("t") in ("inlineStr", "s"))
                check(cells[0].get("r").startswith("A") and cells[1].get("r").startswith("B"))
                check(value(cells[0]) and value(cells[1]))
                records.append({c.get("r")[0]: value(c) for c in cells})
            results.append(records)
        return results

def legacy_copy(raw, title, columns, records):
    # Exercise the unmarked format separately. The original bytes remain the primary fixture.
    buf = io.BytesIO()
    label = columns[0].encode()
    marked = "회수V2".encode() + label
    seen = 0
    with ZipFile(io.BytesIO(raw)) as book, ZipFile(buf, "w") as out:
        for info in book.infolist():
            data = book.read(info)
            if info.filename in ("xl/worksheets/sheet1.xml", "xl/sharedStrings.xml"):
                seen += data.count(marked)
                data = data.replace(marked, label)
            out.writestr(info, data)
    check(seen == 1)
    legacy = buf.getvalue()
    check(read_volume(legacy, {title: columns}) == [records])
    return legacy

def extended_return(archive, report, names, counts, base, headers, expected):
    schema = {
        "PROPERTY": ("reimport-v2/property","매물", headers["매물"] + ["매물건물명","거래유형","매매가(원)","보증금(원)","월세(원)","담당자"]),
        "CONTRACT": ("reimport-v2/contract","계약","계약번호,매물번호,거래유형,체결일,매매가(원),보증금(원),월세(원),잔금일,임대시작일,임대만기일,종료여부,실제종료일,매도인임대인,임대인연락처,임대인고객번호,매수인임차인,임차인연락처,임차인고객번호,계약메모".split(",")),
        "CONTACTS": ("reference-v2/contacts","소유와 점유 대조","관계번호,매물번호,고객번호,역할,시작일,종료일,고객명,연락처,보조연락처".split(",")),
        "SOURCE_IDS": ("reference-v2/source-ids","원본 번호 대조","종류,회수번호,원본출처,원본번호".split(",")),
    }
    stats=report["workbooksV2"]["counts"]
    check(set(stats) == set(schema))
    pending={name for name in names if name.startswith(("reference-v2/","reimport-v2/"))}
    check(pending == {key for key in counts if key.startswith(("reference-v2/","reimport-v2/"))})
    plan=[]
    recovery=set()
    def stage(kind, raw, records):
        if not records:
            return
        ids=[row["A"] for row in records]
        check(len(set(ids))==len(ids) and all(x.isdecimal() for x in ids))
        (base / f"part-{len(plan)}.xlsx").write_bytes(raw)
        plan.append(dict(target=kind,ids=ids,versioned=(recovery=={True})))
    for n in range(1,len([k for k in names if k.startswith("reimport/") and k.endswith(".xlsx")])+1):
        raw=archive.read(f"reimport/SAIRO-{n}.xlsx")
        stage("CUSTOMER",raw,read_volume(raw, headers)[0])
    for kind,(prefix,title,columns) in schema.items():
        record=stats[kind]
        check(record["read"]==sum(record[key] for key in ("written","excluded","failed","unsupported")))
        check(record["normalized"]<=record["written"])
        n=1
        found=[]
        while f"{prefix}-{n}.xlsx" in pending:
            path=f"{prefix}-{n}.xlsx"
            pending.remove(path)
            raw=archive.read(path)
            rows,=read_volume(raw,{title:columns},recovery if kind in ("PROPERTY","CONTRACT") else None)
            check(0<len(rows)==counts[path]<=5000)
            found.extend(rows)
            if kind in ("PROPERTY","CONTRACT"):
                if recovery == {True}:
                    legacy = legacy_copy(raw, title, columns, rows)
                    (base / f"legacy-{len(plan)}.xlsx").write_bytes(legacy)
                stage(kind,raw,rows)
            n+=1
        check(len(found)==record["written"])
        if kind=="PROPERTY":
            check(any(row["A"]==str(expected["property"]["id"]) and row["B"]==expected["property"]["name"] for row in found))
            check(any(row["A"]==str(expected["property"]["id"]) and row.get("R")=="SALE"
                      and row.get("S")=="385000000" and row.get("V")=="회수 시험 담당" for row in found))
            check(all(r.get("R") in (None,"","SALE","JEONSE","MONTHLY") for r in found))
        if kind=="CONTRACT":
            check(len(found)==1)
            contract=found[0]
            check(contract.get("C")=="SALE" and contract.get("E")=="450000000")
            seller,buyer=expected["customers"]
            check(seller["id"] != buyer["id"])
            check((contract["O"],contract["R"]) == (str(seller["id"]),str(buyer["id"])))
            check(contract["B"] == str(expected["contractPropertyId"]))
            check((contract["M"],contract["P"]) == (seller["name"],buyer["name"]))
            check(contract["B"] != str(expected["property"]["id"]) and
                  any(contract["B"] in p["ids"] for p in plan if p["target"]=="PROPERTY"))
    check(not pending and {"CUSTOMER","PROPERTY","CONTRACT"} <= {part["target"] for part in plan})
    links=dict(offer=str(expected["property"]["id"]),signed=str(expected["contractPropertyId"]),
               seller=str(seller["id"]),buyer=str(buyer["id"]),contract=contract["A"])
    (base/"links.json").write_text(json.dumps(links),encoding="utf8")
    (base/"parts.json").write_text(json.dumps(plan),encoding="utf8")

def main():
    check(os.getenv("GITHUB_ACTIONS") == "true" and os.getenv("RUNNER_ENVIRONMENT") == "github-hosted")
    check(os.environ["E2E_STANDARD_RETURN"] == "1" and sys.argv[1].isdigit())
    check(not sys.flags.optimize)
    base = Path(os.environ["E2E_RETURN_DIR"]).resolve()
    check(base.is_relative_to(Path(os.environ["RUNNER_TEMP"]).resolve()))
    headers = json.loads(Path("src/features/migration/model/workbook.json").read_text("utf-8"))
    check(list(map(len, headers.values())) == [7, 16])
    with ZipFile(base / (sys.argv[1] + ".zip")) as archive:
        names = set(archive.namelist())
        check(len(names) == len(archive.namelist()) and archive.testzip() is None)
        raw = archive.read("manifest.json")
        report = json.loads(raw)
        check(report["scope"] == "FULL" and report["exportId"] == int(sys.argv[1]))
        counts = report["rowCounts"]
        stats = report["standardWorkbooks"]["counts"]
        check({"relations.csv", "field_dictionary.csv", "data/customer.csv", "data/property.csv"} <= names)
        tables = {}
        for name, rows in counts.items():
            if name.endswith(".csv"):
                with archive.open(name) as entry:
                    data = csv.reader(io.TextIOWrapper(entry, encoding="utf-8-sig", newline=""))
                    columns = next(data)
                    check(columns)
                    if name in ("data/customer.csv", "data/property.csv"):
                        entries = [dict(zip(columns, row, strict=True)) for row in data]
                        table = {row["id"]: row for row in entries}
                        check(len(table) == len(entries) == rows)
                        tables[name] = table
                    else:
                        check(sum(1 for _ in data) == rows)
        volumes = {name for name in names if name.startswith("reimport/") and name.endswith(".xlsx")}
        check(volumes and volumes == {name for name in counts if name.startswith("reimport/")})
        sheets = [[], []]
        for i in range(1, len(volumes)+1):
            path = f"reimport/SAIRO-{i}.xlsx"
            part = read_volume(archive.read(path), headers)
            check(sum(map(len, part)) == counts[path] <= 5000)
            for dest, values in zip(sheets, part):
                dest.extend(values)
        expected = json.load(sys.stdin)
        if os.getenv("E2E_EXTENDED_RETURN") == "1":
            extended_return(archive, report, names, counts, base, headers, expected)
        else:
            check("workbooksV2" not in report)
            check(not any(n.startswith(("reimport-v2/", "reference-v2/")) for n in names))
        for kind, records in zip(("customer", "property"), sheets):
            values = [row["A"] for row in records]
            check(len(set(values)) == len(values) == stats.get(kind + ".written", 0))
            check(counts[f"data/{kind}.csv"] == stats.get(kind + ".read", 0))
            csv_by_id = tables[f"data/{kind}.csv"]
            for record in records:
                original = csv_by_id[record["A"]]
                check(original["name"] == record["B"])
                if kind == "customer":
                    check(original["phone"] == record.get("D", ""))
                    check(original["memo"] == record.get("G", ""))
                else:
                    check(original["address"] == record.get("C", ""))
        def lookup(index, key):
            return next(row for row in sheets[index] if row["A"] == str(key))
        check(len(expected["customers"]) == 2)
        for item in expected["customers"]:
            record = lookup(0, item["id"])
            check(item["name"] == record["B"])
            check(item["phone"] == record["D"].replace("-", ""))
            check(item["memo"] == record.get("G", ""))
        prop = expected["property"]
        record = lookup(1, prop["id"])
        check(record["B"] == prop["name"] and record["C"] == prop["address"])
        paths = [item["path"] for item in report["attachments"]]
        check(len(set(paths)) == len(paths))
        for item in report["attachments"]:
            check(item["included"] is (item["path"] in names))
        marked = [item["path"] for item in report["attachments"] if item["included"]]
        check(len(marked) == len(set(marked)))
        check(set(marked) == {name for name in names if name.startswith("attachments/")})
        path = "attachments/property_photo/" + str(expected["photo"]) + ".png"
        check(path in marked and archive.read(path) == base64.b64decode(expected["png"], validate=True))
        missing = len(report["attachments"]) - len(marked)
        check(report["attachmentSummary"] == {"included":len(marked), "missing":missing})
        recorded = []
        for titles, sheet in zip(headers.values(), sheets):
            for i, title in enumerate(titles):
                recorded.append(title + " " + format(sum(chr(65+i) in r for r in sheet), ",") + "건")
        check(len(recorded) == 23)
        (base / "recorded.json").write_text(json.dumps(recorded), encoding="utf-8")
        (base / "manifest.json").write_bytes(raw)
        print(json.dumps([len(sheets[0]), len(sheets[1]), len(volumes), len(marked), missing]))

if __name__ == "__main__":
    main()

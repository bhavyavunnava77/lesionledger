"""Read the FHIR findings back, by two toolkits that did not write them.

The app writes a reader's accepted findings as a FHIR R4 transaction bundle
(src/lib/domain/exports.ts, in TypeScript). This script checks that the lesion identity
survives the trip, twice:

  1. From the bundle alone. A separate program (this one, Python, standard library only)
     rebuilds each finding from the bundle: which patient, which study, which lesion, its
     tracking identifier and its size. Every reference must resolve inside the bundle. The
     result is compared with the DICOM record of the same scan (standards.json, itself read
     back from the DICOM files by scripts/read_standards.py and by DCMTK).
  2. From a FHIR server (--server). The same findings are fetched back from the hackathon's
     FHIR server by their DICOM tracking identifier, and every value is compared with the
     bundle. The server is a toolkit of its own: its name and version are read from its
     capability statement and written into the record.

Nothing is written to the server: every request is a read, one at a time, and a
"Retry-After" answer is honoured. The server deletes uploads every night, so the server
check can only be run on the day of a send.

Usage:
  python scripts/read_fhir.py <bundle.json>             check 1, prints a summary
  python scripts/read_fhir.py <bundle.json> --server    checks 1 and 2 (needs SIIM_API_KEY in .env.local)
  add --out docs/fhir_readback.json to keep the record
"""
from __future__ import annotations

import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SERVER = "https://hackathon.siim.org/fhir-r4"
DICOM_UID = "urn:dicom:uid"
LONG_AXIS, VOLUME = "103339001", "118565006"
# What FHIR R4 requires of each resource type the app sends (cardinality 1..* in the specification).
REQUIRED = {
    "Patient": [], "ImagingStudy": ["status", "subject"], "Observation": ["status", "code"],
    "Provenance": ["target", "recorded", "agent"], "DiagnosticReport": ["status", "code"],
}


def uid(value: str | None) -> str | None:
    return value.removeprefix("urn:oid:") if value else None


def identifier(resource: dict, system: str | None) -> str | None:
    """The value of the resource's identifier in one system (None: the identifier that names no system)."""
    for i in resource.get("identifier", []):
        if i.get("system") == system:
            return i.get("value")
    return None


def component(obs: dict, code: str) -> float | None:
    for c in obs.get("component", []):
        if any(k.get("code") == code for k in c.get("code", {}).get("coding", [])):
            return c.get("valueQuantity", {}).get("value")
    return None


def finding(obs: dict) -> dict:
    """One lesion finding as the Observation states it, with no knowledge of how it was written."""
    return {
        "lesion": identifier(obs, None), "tracking_uid": uid(identifier(obs, DICOM_UID)), "status": obs.get("status"),
        "long_axis_mm": component(obs, LONG_AXIS), "volume_ml": component(obs, VOLUME), "body_site": obs.get("bodySite", {}).get("text"),
    }


def read_bundle(bundle: dict) -> dict:
    """Rebuild the findings from the bundle alone, and list everything that does not hold together."""
    problems: list[str] = []
    if bundle.get("resourceType") != "Bundle" or bundle.get("type") != "transaction":
        problems.append("not a transaction Bundle")
    by_url = {e.get("fullUrl"): e.get("resource", {}) for e in bundle.get("entry", [])}
    kinds: dict[str, int] = {}
    for url, r in by_url.items():
        kind = r.get("resourceType", "?")
        kinds[kind] = kinds.get(kind, 0) + 1
        for field in REQUIRED.get(kind, []):
            if not r.get(field):
                problems.append(f"{kind} {url}: required element '{field}' is missing")
        if kind not in REQUIRED:
            problems.append(f"{url}: a resource type the app does not send ({kind})")

    def resolve(ref: dict | None, want: str, where: str) -> dict:
        r = by_url.get((ref or {}).get("reference"))
        if not r or r.get("resourceType") != want:
            problems.append(f"{where}: reference does not resolve to a {want} in the bundle")
            return {}
        return r

    findings = []
    for url, r in by_url.items():
        if r.get("resourceType") != "Observation":
            continue
        f = finding(r)
        f["patient"] = identifier(resolve(r.get("subject"), "Patient", f"Observation {f['lesion']} subject"), "https://www.cancerimagingarchive.net/collection/ucsd-bmets-longitudinal")
        study = resolve((r.get("derivedFrom") or [None])[0], "ImagingStudy", f"Observation {f['lesion']} derivedFrom")
        f["study_uid"] = uid(identifier(study, DICOM_UID))
        f["has_provenance"] = any(p.get("resourceType") == "Provenance" and any(t.get("reference") == url for t in p.get("target", [])) for p in by_url.values())
        if not f["has_provenance"]:
            problems.append(f"Observation {f['lesion']}: no Provenance names it")
        for k in ("lesion", "tracking_uid", "long_axis_mm", "patient", "study_uid"):
            if f[k] in (None, ""):
                problems.append(f"Observation {f['lesion']}: '{k}' cannot be read from the bundle")
        findings.append(f)
    for r in by_url.values():
        if r.get("resourceType") == "Provenance":
            for t in r.get("target", []):
                resolve(t, "Observation", "Provenance target")
        if r.get("resourceType") == "DiagnosticReport":
            for t in r.get("result", []):
                resolve(t, "Observation", "DiagnosticReport result")
            if len(r.get("result", [])) != kinds.get("Observation", 0):
                problems.append("DiagnosticReport: its results are not every finding in the bundle")
    return {"resources": kinds, "findings": findings, "problems": problems}


def against_dicom(findings: list[dict], standards_of) -> dict:
    """Each finding against the DICOM record of the same scan: same lesion, same identifier, same size."""
    rows, problems = [], []
    for f in findings:
        st = standards_of(f["patient"]) if f.get("patient") else None
        scan = next((s for s in (st or {}).get("scans", []) if s["study_uid"] == f["study_uid"]), None)
        lesion = next((x for x in (st or {}).get("lesions", []) if x["label"] == f["lesion"]), None)
        on_scan = (lesion or {}).get("scans", {}).get(scan["tp"]) if scan else None
        row = {
            "lesion": f["lesion"], "study_found_in_dicom_record": bool(scan), "tracking_uid_equal": bool(lesion) and lesion["tracking_uid"] == f["tracking_uid"],
            "long_axis_equal": bool(on_scan) and on_scan["diameter_mm"] == f["long_axis_mm"], "volume_equal": bool(on_scan) and on_scan["volume_ml"] == f["volume_ml"],
        }
        rows.append(row)
        problems += [f"{f['lesion']}: {k.replace('_', ' ')} is false" for k, v in row.items() if v is False]
    return {"findings": rows, "problems": problems}


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect is refused: following it would carry the key header to whatever host it named."""

    def redirect_request(self, *args, **kwargs):
        return None


_OPENER = urllib.request.build_opener(_NoRedirect)


def wait_seconds(header: str | None, attempt: int) -> float:
    """How long to wait before trying again: the server's own figure in seconds when it gives one
    (a date, or anything else, falls back to a short pause), never more than 30 s."""
    try:
        return min(30.0, max(0.0, float(header))) if header else 2.0 * (attempt + 1)
    except ValueError:
        return 2.0 * (attempt + 1)


def get(url: str, key: str, tries: int = 3) -> tuple[int, dict | None]:
    """One read, one at a time. A 429 or 503 is tried again after the wait the server asks for.
    (This script is run by hand and only reads; the app's own client is src/lib/server/siim.ts.)"""
    for attempt in range(tries):
        req = urllib.request.Request(url, headers={"apikey": key, "accept": "application/fhir+json"})
        try:
            with _OPENER.open(req, timeout=60) as r:
                return r.status, json.loads(r.read() or b"null")
        except urllib.error.HTTPError as e:
            if e.code in (429, 503) and attempt < tries - 1:
                time.sleep(wait_seconds(e.headers.get("Retry-After"), attempt))
                continue
            return e.code, None
        except (urllib.error.URLError, TimeoutError):
            return 0, None
    return 0, None


def from_server(findings: list[dict], fetch) -> dict:
    """Fetch each finding back by its tracking identifier and compare it with the bundle, value by value."""
    status, meta = fetch(f"{SERVER}/metadata")
    software = (meta or {}).get("software", {}) if status == 200 else {}
    rows, problems = [], []
    for f in findings:
        query = urllib.parse.quote(f"{DICOM_UID}|urn:oid:{f['tracking_uid']}", safe="")
        status, found = fetch(f"{SERVER}/Observation?identifier={query}&_sort=-_lastUpdated&_count=1")
        obs = ((found or {}).get("entry") or [{}])[0].get("resource") if status == 200 else None
        if not obs:
            rows.append({"lesion": f["lesion"], "found_by_tracking_uid": False})
            problems.append(f"{f['lesion']}: not found on the server by its tracking identifier (answer {status}; the server deletes uploads every night)")
            continue
        back = finding(obs)
        _, patient = fetch(f"{SERVER}/{obs.get('subject', {}).get('reference', 'Patient/none')}")
        _, study = fetch(f"{SERVER}/{(obs.get('derivedFrom') or [{}])[0].get('reference', 'ImagingStudy/none')}")
        ps, prov = fetch(f"{SERVER}/Provenance?target={urllib.parse.quote('Observation/' + obs['id'], safe='')}&_summary=count")
        row = {
            "lesion": f["lesion"], "found_by_tracking_uid": True, "server_id": f"Observation/{obs.get('id')}", "last_updated": obs.get("meta", {}).get("lastUpdated"),
            **{f"{k}_equal": back[k] == f[k] for k in ("lesion", "tracking_uid", "status", "long_axis_mm", "volume_ml", "body_site")},
            "patient_equal": identifier(patient or {}, "https://www.cancerimagingarchive.net/collection/ucsd-bmets-longitudinal") == f["patient"],
            "study_uid_equal": uid(identifier(study or {}, DICOM_UID)) == f["study_uid"],
            "provenance_on_server": bool(ps == 200 and (prov or {}).get("total", 0) > 0),
        }
        rows.append(row)
        problems += [f"{f['lesion']}: {k.replace('_', ' ')} is false" for k, v in row.items() if v is False]
    return {"server": SERVER, "software": {"name": software.get("name"), "version": software.get("version")}, "fhir_version": (meta or {}).get("fhirVersion"), "findings": rows, "problems": problems}


def key_from(env: Path) -> str | None:
    if not env.exists():
        return None
    m = re.search(r'^\s*SIIM_API_KEY\s*=\s*"?([^"\n]+)"?', env.read_text(), re.M)
    return m.group(1).strip() if m else None


def main(argv: list[str]) -> int:
    paths = [a for a in argv if not a.startswith("--")]
    if not paths:
        print(__doc__)
        return 2
    out = argv[argv.index("--out") + 1] if "--out" in argv else None
    bundle_path = Path(paths[0])
    alone = read_bundle(json.loads(bundle_path.read_text()))

    def standards_of(patient: str):
        p = ROOT / "webdata" / "ucsd" / patient / "standards.json"
        return json.loads(p.read_text()) if re.fullmatch(r"[A-Za-z0-9_]+", patient or "") and p.exists() else None

    dicom = against_dicom(alone["findings"], standards_of)
    record = {
        "what": "The app's FHIR findings read back by programs that did not write them (scripts/read_fhir.py). Agreement of identifiers and measured values, not a clinical check.",
        "bundle": bundle_path.name, "checked_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "bundle_alone": {"reader": "scripts/read_fhir.py (Python standard library)", **alone},
        "against_the_dicom_record": dicom,
    }
    print(f"bundle alone: {alone['resources']}, {len(alone['findings'])} finding(s), {len(alone['problems'])} problem(s)")
    print(f"against the DICOM record: {sum(all(v is not False for v in r.values()) for r in dicom['findings'])} of {len(dicom['findings'])} finding(s) equal, {len(dicom['problems'])} problem(s)")
    problems = alone["problems"] + dicom["problems"]
    if "--server" in argv:
        key = key_from(ROOT / ".env.local")
        if not key:
            print("no SIIM_API_KEY in .env.local: the server check was not run")
            return 2
        server = from_server(alone["findings"], lambda url: get(url, key))
        record["from_the_server"] = server
        problems += server["problems"]
        print(f"from the server ({server['software']['name']} {server['software']['version']}): {sum(all(v is not False for v in r.values()) for r in server['findings'])} of {len(server['findings'])} finding(s) equal, {len(server['problems'])} problem(s)")
    record["ok"] = not problems
    for p in problems:
        print("  problem:", p)
    if out:
        Path(out).write_text(json.dumps(record, indent=1) + "\n")
        print("written", out)
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

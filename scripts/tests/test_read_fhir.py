"""Reading the FHIR findings back: from the bundle alone, against the DICOM record, and from a server.

  .venv/bin/python -m unittest scripts.tests.test_read_fhir -v
"""
import copy
import unittest

from scripts import read_fhir as rf

TCIA = "https://www.cancerimagingarchive.net/collection/ucsd-bmets-longitudinal"
OBS = {
    "resourceType": "Observation", "status": "preliminary", "code": {"text": "Brain metastasis L7"},
    "identifier": [{"system": "urn:dicom:uid", "value": "urn:oid:1.2.3.7"}, {"value": "L7"}],
    "subject": {"reference": "urn:uuid:p"}, "derivedFrom": [{"reference": "urn:uuid:s"}], "bodySite": {"text": "Brain, right"},
    "component": [
        {"code": {"coding": [{"code": "103339001"}]}, "valueQuantity": {"value": 3.8, "unit": "mm"}},
        {"code": {"coding": [{"code": "118565006"}]}, "valueQuantity": {"value": 0.0186, "unit": "mL"}},
    ],
}
BUNDLE = {"resourceType": "Bundle", "type": "transaction", "entry": [
    {"fullUrl": "urn:uuid:p", "resource": {"resourceType": "Patient", "identifier": [{"system": TCIA, "value": "TEST"}]}},
    {"fullUrl": "urn:uuid:s", "resource": {"resourceType": "ImagingStudy", "status": "available", "subject": {"reference": "urn:uuid:p"}, "identifier": [{"system": "urn:dicom:uid", "value": "urn:oid:1.2.3"}]}},
    {"fullUrl": "urn:uuid:o", "resource": OBS},
    {"fullUrl": "urn:uuid:v", "resource": {"resourceType": "Provenance", "target": [{"reference": "urn:uuid:o"}], "recorded": "2026-12-01T00:00:00Z", "agent": [{"who": {"display": "x"}}]}},
    {"fullUrl": "urn:uuid:r", "resource": {"resourceType": "DiagnosticReport", "status": "preliminary", "code": {"text": "MR Brain"}, "result": [{"reference": "urn:uuid:o"}]}},
]}
STANDARDS = {"scans": [{"tp": "02", "study_uid": "1.2.3"}], "lesions": [{"label": "L7", "tracking_uid": "1.2.3.7", "scans": {"02": {"diameter_mm": 3.8, "volume_ml": 0.0186}}}]}


def without(bundle, url):
    b = copy.deepcopy(bundle)
    b["entry"] = [e for e in b["entry"] if e["fullUrl"] != url]
    return b


class BundleAlone(unittest.TestCase):
    def test_a_finding_is_rebuilt_from_the_bundle_with_its_patient_study_identifier_and_size(self):
        r = rf.read_bundle(BUNDLE)
        self.assertEqual(r["problems"], [])
        self.assertEqual(r["resources"], {"Patient": 1, "ImagingStudy": 1, "Observation": 1, "Provenance": 1, "DiagnosticReport": 1})
        self.assertEqual(r["findings"], [{"lesion": "L7", "tracking_uid": "1.2.3.7", "status": "preliminary", "long_axis_mm": 3.8, "volume_ml": 0.0186,
                                          "body_site": "Brain, right", "patient": "TEST", "study_uid": "1.2.3", "has_provenance": True}])

    def test_a_reference_that_does_not_resolve_and_a_finding_without_provenance_are_problems(self):
        self.assertTrue(any("derivedFrom" in p for p in rf.read_bundle(without(BUNDLE, "urn:uuid:s"))["problems"]))
        self.assertIn("Observation L7: no Provenance names it", rf.read_bundle(without(BUNDLE, "urn:uuid:v"))["problems"])

    def test_a_missing_required_element_and_a_missing_tracking_identifier_are_problems(self):
        b = copy.deepcopy(BUNDLE)
        del b["entry"][2]["resource"]["status"]
        b["entry"][2]["resource"]["identifier"] = [{"value": "L7"}]
        problems = rf.read_bundle(b)["problems"]
        self.assertTrue(any("required element 'status' is missing" in p for p in problems))
        self.assertIn("Observation L7: 'tracking_uid' cannot be read from the bundle", problems)

    def test_a_report_must_name_every_finding(self):
        b = copy.deepcopy(BUNDLE)
        b["entry"][4]["resource"]["result"] = []
        self.assertIn("DiagnosticReport: its results are not every finding in the bundle", rf.read_bundle(b)["problems"])


class AgainstDicom(unittest.TestCase):
    def test_equal_identifier_and_sizes_pass_and_a_different_size_is_named(self):
        f = rf.read_bundle(BUNDLE)["findings"]
        self.assertEqual(rf.against_dicom(f, lambda p: STANDARDS)["problems"], [])
        other = copy.deepcopy(STANDARDS)
        other["lesions"][0]["scans"]["02"]["diameter_mm"] = 4.1
        self.assertEqual(rf.against_dicom(f, lambda p: other)["problems"], ["L7: long axis equal is false"])

    def test_a_study_or_patient_the_dicom_record_does_not_hold_is_a_problem(self):
        f = rf.read_bundle(BUNDLE)["findings"]
        self.assertIn("L7: study found in dicom record is false", rf.against_dicom(f, lambda p: None)["problems"])


class FromServer(unittest.TestCase):
    def server(self, obs):
        def fetch(url):
            if url.endswith("/metadata"):
                return 200, {"software": {"name": "Some FHIR Server", "version": "1.0"}, "fhirVersion": "4.0.1"}
            if "/Observation?" in url:
                return 200, {"entry": [{"resource": obs}]} if obs else {"total": 0}
            if "/Patient/" in url:
                return 200, {"identifier": [{"system": TCIA, "value": "TEST"}]}
            if "/ImagingStudy/" in url:
                return 200, {"identifier": [{"system": "urn:dicom:uid", "value": "urn:oid:1.2.3"}]}
            if "/Provenance?" in url:
                return 200, {"total": 1}
            return 404, None
        return fetch

    def stored(self, **change):
        return {**copy.deepcopy(OBS), "id": "41", "subject": {"reference": "Patient/9"}, "derivedFrom": [{"reference": "ImagingStudy/12"}], **change}

    def test_a_finding_fetched_by_its_tracking_identifier_is_compared_value_by_value(self):
        r = rf.from_server(rf.read_bundle(BUNDLE)["findings"], self.server(self.stored()))
        self.assertEqual(r["problems"], [])
        self.assertEqual(r["software"], {"name": "Some FHIR Server", "version": "1.0"})
        self.assertEqual(r["findings"][0]["server_id"], "Observation/41")

    def test_a_changed_value_on_the_server_is_named_and_a_finding_that_is_gone_is_said_to_be_gone(self):
        changed = self.stored(bodySite={"text": "Brain, left"})
        self.assertEqual(rf.from_server(rf.read_bundle(BUNDLE)["findings"], self.server(changed))["problems"], ["L7: body site equal is false"])
        gone = rf.from_server(rf.read_bundle(BUNDLE)["findings"], self.server(None))
        self.assertEqual(gone["findings"], [{"lesion": "L7", "found_by_tracking_uid": False}])
        self.assertIn("not found on the server", gone["problems"][0])


if __name__ == "__main__":
    unittest.main()

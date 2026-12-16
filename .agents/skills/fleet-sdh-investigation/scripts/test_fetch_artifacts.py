#!/usr/bin/env python3
"""Unit tests for fetch_artifacts.py (parsing and zip safety only; nothing here touches the network).

Run from this directory:  python3 -m unittest test_fetch_artifacts -v
"""

import os
import tempfile
import unittest
import zipfile

import fetch_artifacts as fa

HASH_A = "a" * 64
HASH_B = "b" * 64
HASH_C = "c" * 64
HASH_D = "d" * 64


def by_name(entries):
    return {entry["name"]: entry for entry in entries}


class ParseEntriesTest(unittest.TestCase):
    def test_one_line_curl_layout(self):
        text = f"""* curl -s -L -H "Authorization: 0123456789abcdef" -o 'diag.zip' "https://upload.elastic.co/d/{HASH_A}\""""
        entries = fa.parse_entries(text)
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["name"], "diag.zip")
        self.assertEqual(entries[0]["token"], "0123456789abcdef")
        self.assertEqual(entries[0]["hash"], HASH_A)

    def test_block_layout_pairs_name_url_and_token(self):
        text = (
            "File name: logs.txt\n"
            f"You can download the file here: https://upload.elastic.co/d/{HASH_A}.\n"
            "Use this Authorization Token: 0123456789abcdef\n\n"
            "File name: logs_9.4.2.txt(working without issues)\n"
            f"You can download the file here: https://upload.elastic.co/d/{HASH_B}.\n"
            "Use this Authorization Token: fedcba9876543210\n"
        )
        entries = by_name(fa.parse_entries(text))
        self.assertEqual(entries["logs.txt"]["token"], "0123456789abcdef")
        # A trailing "(note)" is not part of the file name.
        self.assertEqual(entries["logs_9.4.2.txt"]["token"], "fedcba9876543210")

    def test_unrelated_token_is_not_attached_to_a_tokenless_link(self):
        text = (
            "File name: orphan.png\n"
            f"You can download the file here: https://upload.elastic.co/d/{HASH_C}.\n"
            "\n"
            "Some unrelated text\n"
            "Use this Authorization Token: 1111111111111111\n"
        )
        entries = fa.parse_entries(text)
        self.assertEqual(len(entries), 1)
        self.assertIsNone(entries[0]["token"])

    def test_duplicate_hash_is_listed_once(self):
        line = f'curl -H "Authorization: 2222222222222222" -o logs.txt "https://upload.elastic.co/d/{HASH_D}"\n'
        self.assertEqual(len(fa.parse_entries(line + line)), 1)

    def test_hostile_file_name_is_sanitized_and_never_executed(self):
        text = f"""curl -H "Authorization: 0123456789abcdef" -o '../../etc/evil$(touch pwned).zip' "https://upload.elastic.co/d/{HASH_A}"; touch injected"""
        entries = fa.parse_entries(text)
        self.assertEqual(len(entries), 1)
        name = entries[0]["name"]
        self.assertNotIn("/", name)
        self.assertNotIn("$", name)
        self.assertFalse(name.startswith("."))
        self.assertFalse(os.path.exists("pwned") or os.path.exists("injected"))

    def test_non_upload_hosts_are_ignored(self):
        text = 'curl -H "Authorization: 0123456789abcdef" -o x "https://example.com/d/' + HASH_A + '"'
        self.assertEqual(fa.parse_entries(text), [])


class ExtractZipTest(unittest.TestCase):
    def test_path_traversal_is_refused_and_nothing_escapes(self):
        with tempfile.TemporaryDirectory() as tmp:
            archive = os.path.join(tmp, "evil.zip")
            with zipfile.ZipFile(archive, "w") as z:
                z.writestr("../escape.txt", "x")
                z.writestr("ok.txt", "y")
            extracted, status = fa.extract_zip(archive)
            self.assertIsNone(extracted)
            self.assertEqual(status, "zip_path_traversal")
            self.assertFalse(os.path.exists(os.path.join(tmp, "escape.txt")))

    def test_normal_zip_is_extracted_next_to_itself(self):
        with tempfile.TemporaryDirectory() as tmp:
            archive = os.path.join(tmp, "good.zip")
            with zipfile.ZipFile(archive, "w") as z:
                z.writestr("a/ok.txt", "y")
            extracted, status = fa.extract_zip(archive)
            self.assertEqual(status, "extracted")
            self.assertTrue(os.path.exists(os.path.join(extracted, "a", "ok.txt")))

    def test_non_zip_is_reported_not_raised(self):
        with tempfile.TemporaryDirectory() as tmp:
            archive = os.path.join(tmp, "fake.zip")
            with open(archive, "w") as f:
                f.write("not a zip")
            self.assertEqual(fa.extract_zip(archive), (None, "not_a_zip"))


if __name__ == "__main__":
    unittest.main()

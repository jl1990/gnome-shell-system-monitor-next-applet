import json
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]


class PackageTests(unittest.TestCase):
    def test_release_notes_use_only_commit_subjects(self):
        result = subprocess.run(['bash', 'scripts/cut-release.sh', '--notes-only', 'HEAD~1'],
                                cwd=ROOT, stdout=subprocess.PIPE, text=True)
        self.assertEqual(result.returncode, 0)
        version = json.loads((ROOT / 'package.json').read_text())['version']
        self.assertTrue(result.stdout.startswith('# Pulse Panel ' + version))
        self.assertEqual(result.stdout.count('\n- '), 1)

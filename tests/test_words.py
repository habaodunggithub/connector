import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEXT = r"'((?:[^'\\]|\\.)*)'"


class WordsTest(unittest.TestCase):
    """Every sentence a person can see has a Vietnamese one, with the same {parts}."""

    def setUp(self):
        source = (ROOT / "ui/vi.js").read_text()
        pairs = re.findall(r"^  (?:" + TEXT + r"|(\w+)):\s+" + TEXT + ",$", source, re.M)
        self.words = {quoted or bare: said for quoted, bare, said in pairs}
        self.assertEqual(len(self.words), len(re.findall(r",$", source, re.M)))

    def test_all_translated(self):
        used = set()
        for path in (ROOT / "ui").rglob("*.js"):
            if path.name == "vi.js":
                continue
            source = path.read_text()
            for call in re.findall(r"\bt\(((?:" + TEXT + r"|[^()'])*)", source):
                # t('…'), or t(one ? '…' : '…'); what follows a comma are values.
                used.update(re.findall(TEXT, re.split(r"'\s*,\s*\{", call[0] + "")[0] + "'"))
            used.update(re.findall(r"\[\w+, '[^']+', '([^']+)'\]", source))  # the row of keys
            # What goes wrong in a file is translated where it is shown.
            used.update(re.findall(r"(?:Error\(|say\(|const [A-Z_]+ = )'([A-Z][^']+\.)'", source))
        for name in ("host/connector.py", "host/windows.py", "host/windows_database.py", "host/windows_machine.py"):
            used.update(re.findall(r'(?:ValueError\(|or |health=\[)"([A-Z][^"{]+\.)"', (ROOT / name).read_text()))
        used.update(re.findall(r'reply\(error="([^"]+)"', (ROOT / "host/manage.py").read_text()))
        for path in (ROOT / "app/src/main/java").rglob("*.java"):
            used.update(m.removesuffix("\\n") for m in re.findall(r'"([A-Z][^"]+ [^"]+\.(?:\\n)?)"', path.read_text()))
        self.assertGreater(len(used), 150)
        self.assertEqual(sorted(used - set(self.words)), [])

    def test_same_parts(self):
        for english, said in self.words.items():
            self.assertEqual(set(re.findall(r"\{\w+\}", english)), set(re.findall(r"\{\w+\}", said)), english)

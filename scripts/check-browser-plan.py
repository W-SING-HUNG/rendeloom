"""Check the local runner's mapping, boundaries and rejection of unexpected commands."""
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
ENTRY = ROOT / "scripts/browser-checks.py"
api = runpy.run_path(str(ENTRY))
plan, read_plan, clean = (api[k] for k in ("workflow_cases", "read_plan", "clean_environment"))


class BrowserPlan(unittest.TestCase):
    def test_workflow_and_viewports(self):
        all_cases = read_plan()
        self.assertEqual({c.group for c in all_cases}, {"chromium","experience","scheduling-candidate-lifecycle","scheduling-calendar","account-isolation"})
        self.assertEqual([dict(c.variables) for c in all_cases if c.script.endswith("check-scoped-downloads.py")],
                         [{"RL_WIDTH":"390","RL_HEIGHT":"844"},{"RL_WIDTH":"834","RL_HEIGHT":"1194"},{"RL_WIDTH":"1440","RL_HEIGHT":"900"}])
        self.assertEqual(len(all_cases), len(set(all_cases)))
        self.assertIn("scripts/check-browser-plan.py", [c.script for c in all_cases])

    def test_only_source_checks_and_literal_viewports(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            (root/"scripts").mkdir()
            (root/"scripts/check-demo.py").touch()
            group = lambda line: {"example": {"steps": [{"run": line}]}}
            self.assertEqual(len(plan(group("RL_WIDTH=390 python scripts/check-demo.py"), root)), 1)
            for command in ("python scripts/../other.py", "python scripts/check-missing.py", "python scripts/check-demo.py && echo OK",
                            "XX=1 python scripts/check-demo.py", "RL_WIDTH=1 RL_WIDTH=2 python scripts/check-demo.py",
                            "python scripts/check-demo.py --smoke", "bash scripts/check-demo.py"):
                with self.subTest(command=command), self.assertRaises(ValueError):
                    plan(group(command), root)

    def test_scaled_down_environment_is_not_inherited(self):
        with patch.dict(os.environ, {"RL_WIDTH":"320","HTTP_CONTEXT_SMOKE":"1","DATABASE_PATH":"/private/db",
                                     "SESSION_TOKEN":"example","RL_REPORT_LARGE_ONLY":"1"}):
            env=clean("/example/chrome")
        self.assertEqual(env["CHROME_BIN"],"/example/chrome")
        self.assertFalse({"HTTP_CONTEXT_SMOKE","RL_WIDTH","DATABASE_PATH","SESSION_TOKEN","RL_REPORT_LARGE_ONLY"} & set(env))

    def test_failure_code_output_and_remaining_cases_are_preserved(self):
        with TemporaryDirectory() as tmp:
            base = Path(tmp)
            scripts = base/"scripts"
            scripts.mkdir()
            entry = scripts/ENTRY.name
            shutil.copyfile(ENTRY, entry)
            (scripts/"check-first.py").write_text("import sys; print('first check'); sys.exit(7)")
            (scripts/"check-second.py").write_text("import os; assert 'SESSION_TOKEN' not in os.environ; print(os.environ['RL_WIDTH'])")
            workflow = base/".github/workflows/browser.yml"
            workflow.parent.mkdir(parents=True)
            workflow.write_text("jobs:\n  fixture:\n    steps:\n    - run: |\n        python scripts/check-first.py\n        RL_WIDTH=390 python scripts/check-second.py\n")
            env = {**os.environ, "CHROME_BIN":sys.executable, "SESSION_TOKEN":"fixture"}
            res = subprocess.run([sys.executable,str(entry),"--output",str(base/"results")],
                                 env=env,capture_output=True,text=True)
            self.assertEqual(res.returncode,7,res.stderr)
            reportfile, = (base/"results").glob("run-*/report.json")
            report = json.loads(reportfile.read_text())
            self.assertEqual((report["planned"],report["completed"],report["interrupted"]),(2,2,False))
            self.assertEqual([r["exit"] for r in report["results"]],[7,0])
            self.assertEqual([(reportfile.parent/r["log"]).read_text().strip() for r in report["results"]],["first check","390"])

    def test_list_selection_and_invalid_group(self):
        listed=subprocess.run([sys.executable,str(ENTRY),"--list","--json","--group","experience"],capture_output=True,check=True)
        cases=json.loads(listed.stdout)
        self.assertEqual(cases,[c.record() for c in read_plan() if c.group=="experience"])
        failed=subprocess.run([sys.executable,str(ENTRY),"--list","--group","typo"],capture_output=True)
        self.assertEqual(failed.returncode,2)


if __name__ == "__main__":
    unittest.main()

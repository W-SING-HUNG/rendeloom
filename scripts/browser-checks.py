"""Run RendeLoom's checked-in browser workflow against local test servers."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
DRIVER = re.compile(r"playwright==[0-9]+(?:\.[0-9]+){2}")
SCRIPT = re.compile(r"scripts/check-[a-z0-9-]+\.py")
SETTING = re.compile(r"(RL_WIDTH|RL_HEIGHT)=([1-9][0-9]{0,3})")


@dataclass(frozen=True)
class Case:
    group: str
    script: str
    variables: tuple

    def record(self):
        return {"group": self.group, "script": self.script, "variables": dict(self.variables)}


def workflow_cases(jobs, root=ROOT):
    """Accept checked-in local test invocations, never shell syntax or setup steps."""
    cases = []
    if not isinstance(jobs, dict) or not jobs:
        raise ValueError("No browser workflow jobs.")
    for name, job in jobs.items():
        if not re.fullmatch(r"[a-z][a-z0-9-]*", name):
            raise ValueError(f"Unexpected job name: {name}")
        if name == "scheduling" and job.get("needs"):
            if any("python" in s.get("run", "") or "scripts/" in s.get("run", "") for s in job["steps"]):
                raise ValueError("Browser commands cannot be placed in the aggregate gate.")
            continue
        if any(k in job for k in ("matrix", "strategy", "env", "if", "needs", "defaults")):
            raise ValueError(f"Unsupported conditional or environment in {name}.")
        before = len(cases)
        for step in job["steps"]:
            if "run" not in step:
                continue
            if any(k in step for k in ("env", "if", "working-directory", "continue-on-error", "shell")):
                raise ValueError(f"Unsupported execution settings in {name}: {step.get('name')}")
            for line in step["run"].splitlines():
                if not line.strip():
                    continue
                words = shlex.split(line)
                if words == ["python", "-m", "pip", "install", "-r", "scripts/browser-requirements.txt"] or (
                    len(words) == 5 and words[:4] == ["python", "-m", "pip", "install"] and DRIVER.fullmatch(words[4])
                ):
                    continue
                variables = {}
                while words and (match := SETTING.fullmatch(words[0])):
                    key, value = match.groups()
                    if key in variables:
                        raise ValueError(f"Duplicate viewport setting: {key}")
                    variables[key] = value
                    words.pop(0)
                if len(words) != 2 or words[0] != "python" or not SCRIPT.fullmatch(words[1]):
                    raise ValueError(f"Unrecognized browser workflow command in {name}: {line}")
                path = root / words[1]
                if path.resolve() != path or not path.is_file():
                    raise ValueError(f"Missing regular browser check: {words[1]}")
                cases.append(Case(name, words[1], tuple(variables.items())))
        if len(cases) == before:
            raise ValueError(f"No browser checks found in {name}.")
    return cases


def read_plan():
    import yaml
    try:
        workflow = yaml.safe_load((ROOT / ".github/workflows/browser.yml").read_text(encoding="utf-8"))
    except yaml.YAMLError as error:
        raise ValueError("Invalid workflow YAML.") from error
    return workflow_cases(workflow["jobs"])


def clean_environment(chrome):
    # Local browser tests need OS/runtime paths, not arbitrary scenario overrides,
    # account credentials, deployment variables or an existing database.
    allowed = {"PATH", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "SYSTEMROOT", "WINDIR",
               "TMP", "TEMP", "TMPDIR", "COMSPEC", "PATHEXT", "LANG", "LC_ALL", "TZ",
               "LD_LIBRARY_PATH", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR", "PLAYWRIGHT_BROWSERS_PATH",
               "VIRTUAL_ENV", "DISPLAY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS"}
    env = {k: v for k, v in os.environ.items() if k.upper() in allowed}
    env["PATH"] = str(Path(sys.executable).parent) + os.pathsep + env.get("PATH", "")
    return {**env, "CHROME_BIN": chrome, "PYTHONUNBUFFERED": "1", "PYTHONDONTWRITEBYTECODE": "1"}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--list", action="store_true", help="list jobs and each exact invocation without running tests")
    parser.add_argument("--json", action="store_true", help="machine-readable list (use with --list)")
    parser.add_argument("--group", action="append", help="run only a named workflow group; repeat to combine groups")
    parser.add_argument("--jobs", type=int, choices=range(1, 4), default=1, help="maximum simultaneous local checks (default: 1)")
    parser.add_argument("--output", type=Path, help="parent directory for a new log directory (default: test-results/browser)")
    args = parser.parse_args(argv)
    if args.json and not args.list:
        parser.error("--json requires --list")
    try:
        cases = read_plan()
    except ImportError:
        parser.exit(2, "Install the browser test dependencies: python -m pip install -r scripts/browser-requirements.txt\n")
    except (KeyError, OSError, TypeError, ValueError) as error:
        parser.exit(2, f"Cannot read the browser workflow: {error}\n")
    groups = list(dict.fromkeys(c.group for c in cases))
    unknown = set(args.group or ()) - set(groups)
    if unknown:
        parser.error(f"unknown group(s): {', '.join(sorted(unknown))}; choose from {', '.join(groups)}")
    cases = [c for c in cases if not args.group or c.group in args.group]
    if args.list:
        if args.json:
            print(json.dumps([c.record() for c in cases], indent=2))
        else:
            for c in cases:
                print(c.group, *[k + "=" + v for k,v in c.variables], c.script)
            print(f"{len(cases)} checks")
        return 0
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        parser.exit(2, "Install the browser test dependencies: python -m pip install -r scripts/browser-requirements.txt\n")
    chrome = os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
    if not chrome:
        with sync_playwright() as browsers:
            chrome = browsers.chromium.executable_path
    exe = shutil.which(chrome)
    if not exe:
        parser.exit(2, "Install Chromium (python -m playwright install chromium), or set CHROME_BIN to its executable.\n")
    env = clean_environment(exe)
    parent = args.output or ROOT / "test-results/browser"
    parent.mkdir(exist_ok=True, parents=True)
    out = Path(tempfile.mkdtemp(prefix="run-", dir=parent))
    print(f"{len(cases)} checks · {args.jobs} at a time · logs: {out}", flush=True)
    cancelled = threading.Event()
    results = [None] * len(cases)
    lock = threading.Lock()

    def run(item):
        i, c = item
        if cancelled.is_set():
            return
        logname = f"{i+1:03}-{c.group}-{Path(c.script).stem}.log"
        started = time.monotonic()
        with (out / logname).open("wb") as log:
            with subprocess.Popen([sys.executable, str(ROOT / c.script)], cwd=ROOT,
                                  env={**env, **dict(c.variables)}, stdin=subprocess.DEVNULL,
                                  stdout=log, stderr=subprocess.STDOUT,
                                  start_new_session=os.name == "posix") as child:
                while child.poll() is None:
                    if cancelled.wait(.25):
                        try:
                            if os.name == "posix":
                                os.killpg(child.pid, signal.SIGTERM)
                            else:
                                child.terminate()
                            child.wait(timeout=5)
                        except ProcessLookupError:
                            pass
                        except subprocess.TimeoutExpired:
                            if os.name == "posix":
                                os.killpg(child.pid, signal.SIGKILL)
                            else:
                                child.kill()
                        break
                code = child.wait()
        with lock:
            results[i] = {**c.record(), "exit": code, "seconds": round(time.monotonic()-started, 2), "log": logname}
            count = sum(r is not None for r in results)
            print(f"[{count}/{len(cases)}] {'PASS' if code == 0 else 'FAIL'} {c.group}: {c.script} ({results[i]['seconds']}s)", flush=True)

    old = signal.signal(signal.SIGINT, lambda *_: cancelled.set())
    try:
        with ThreadPoolExecutor(max_workers=args.jobs) as pool:
            list(pool.map(run, enumerate(cases)))
    finally:
        signal.signal(signal.SIGINT, old)
    report = {"planned": len(cases), "completed": sum(r is not None for r in results),
              "interrupted": cancelled.is_set(), "results": [r for r in results if r is not None]}
    (out / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    failed = [r for r in report["results"] if r["exit"]]
    print(f"{report['completed'] - len(failed)} passed, {len(failed)} failed; report: {out / 'report.json'}", flush=True)
    if cancelled.is_set():
        return 130
    return (failed[0]["exit"] if 0 < failed[0]["exit"] <= 255 else 1) if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())

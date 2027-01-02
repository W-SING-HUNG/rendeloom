"""Build the desktop development kit from the verified, named source release."""

from argparse import ArgumentParser
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
import re
from stat import S_IFREG
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
TEMPLATES = {
    "README.md": "README.md.in",
    "README.en.md": "README.en.md.in",
    "Start-Windows.cmd": "Start-Windows.cmd.in",
    "Start-macOS.command": "Start-macOS.command",
    "Start.sh": "Start.sh",
    "tools/verify-source.mjs": "tools/verify-source.mjs",
    "tools/workspace.mjs": "tools/workspace.mjs",
}


def digest(data):
    return sha256(data).hexdigest()


def store(path, data):
    """Do not replace existing releases or follow output symlinks."""
    if path.is_symlink():
        raise ValueError(f"Expected a regular output file: {path.name}")
    try:
        with path.open("xb") as target:
            target.write(data)
    except FileExistsError:
        if not path.is_file() or path.read_bytes() != data:
            raise ValueError(f"Different output exists: {path.name}. Use a new directory.")


def build(output):
    version = json.loads((ROOT / "package.json").read_bytes())["version"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("Expected a numeric release version.")
    name = f"rendeloom-{version}"
    source_dir = ROOT / "public/downloads"
    source = (source_dir / f"{name}.zip").read_bytes()
    source_hash = digest(source)
    expected = f"{source_hash}  {name}.zip\n"
    if (source_dir / f"SHA256SUMS-{version}.txt").read_text() != expected:
        raise ValueError("Source checksum does not match its named archive.")

    entries, files = {}, []
    manifest = json.loads((ROOT / "server/distribution-files.json").read_bytes())
    if sorted(set(manifest)) != manifest:
        raise ValueError("The distribution manifest must be sorted and unique.")
    with ZipFile(BytesIO(source)) as archive:
        if sorted(archive.namelist()) != [f"{name}/{p}" for p in manifest]:
            raise ValueError("Source archive does not match the distribution manifest.")
        for path in manifest:
            if not re.fullmatch(r"[A-Za-z0-9_./-]+", path) or any(
                p in ("", ".", "..") for p in path.split("/")
            ) or PurePosixPath(path).is_absolute():
                raise ValueError(f"Invalid distribution path: {path}")
            contents = archive.read(f"{name}/{path}")
            if (ROOT / path).read_bytes() != contents:
                raise ValueError(f"Source changed since packaging: {path}")
            entries[f"project/{path}"] = contents
            files.append({"path": path, "sha256": digest(contents)})
    for output_name, template in TEMPLATES.items():
        data = entries[f"project/packaging/development-kit/{template}"]
        if output_name.endswith(".md"):
            data = data.replace(b"{{VERSION}}", version.encode("ascii"))
        if output_name.endswith(".cmd"):
            data = data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        entries[output_name] = data
    manifest_data = {"version": version, "sourceArchiveSha256": source_hash, "files": files}
    entries["tools/source-manifest.json"] = (
        json.dumps(manifest_data, ensure_ascii=False, indent=2) + "\n"
    ).encode("utf-8")

    result = BytesIO()
    with ZipFile(result, "w") as kit:
        for path, data in sorted(entries.items()):
            entry = ZipInfo(f"RendeLoom-{version}-dev/{path}", (1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            executable = path in ("Start.sh", "Start-macOS.command")
            entry.external_attr = (S_IFREG | (0o755 if executable else 0o644)) << 16
            kit.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    data = result.getvalue()
    checksum = digest(data)
    output.mkdir(parents=True, exist_ok=True)
    filename = name + "-development.zip"
    store(output / filename, data)
    store(output / (name + "-development.sha256.txt"),
          f"{checksum}  {filename}\n".encode("ascii"))
    print(f"{filename}: {len(files)} source files; SHA-256 {checksum}")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "release-artifacts",
                        help="output directory (default: release-artifacts)")
    args = parser.parse_args()
    try:
        build(args.output)
    except FileNotFoundError as exc:
        parser.exit(1, f"Missing {exc.filename}. Run npm run release:source first.\n")
    except (ValueError, OSError) as exc:
        parser.exit(1, f"{exc}\n")

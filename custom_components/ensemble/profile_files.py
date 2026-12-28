"""Bounded profile archives. Every function here runs on the executor."""

import hashlib
import io
import re
import stat
import tempfile
import zipfile
import zlib
from datetime import UTC, datetime
from pathlib import Path

from PIL import Image

from . import schema

# Bytes limit both transport and extracted contents. Pixels bound the memory needed to decode a
# compressed image.
LIMIT = 48_000_000
MAX_FILES = 192
MAX_PIXELS = 24_000_000
ALLOWED = re.compile(
    r"config/(?:scenes/)?[a-z][a-z0-9_]{0,62}\.yaml|(?:backgrounds|logos)/[A-Za-z0-9_-]{1,180}\.(?:webp|png|jpg|jpeg)"
)
# Optional installation notes in older profile distributions never reach disk.
NOTE = re.compile(r"START-HERE\.md|Check-[A-Za-z0-9_-]{1,52}\.jinja")
FOLDERS = {
    "userdata/",
    "userdata/config/",
    "userdata/backgrounds/",
    "userdata/logos/",
    "userdata/config/scenes/",
}


def validate_size(name: str, size: int, total: int) -> None:
    """Apply the same limits to directory exports and archive imports."""
    maximum = 512_000 if name.startswith("config/") else 12_000_000
    if size > maximum or total > LIMIT:
        raise ValueError("Profile exceeds the file or archive size limit.")


def snapshot(root: Path) -> dict[str, bytes]:
    """Never overwrite or export unknown local content, symlinks or special files."""
    files = {}
    total = 0
    if root.is_symlink() or not root.is_dir():
        raise ValueError("Expected a local userdata directory.")
    for folder in root.iterdir():
        if (
            folder.name not in {"config", "backgrounds", "logos"}
            or folder.is_symlink()
            or not folder.is_dir()
        ):
            raise ValueError("Move unrelated files out of userdata before continuing.")
        for file in folder.rglob("*"):
            if (
                file == root / "config/scenes"
                and file.is_dir()
                and not file.is_symlink()
            ):
                continue
            name = file.relative_to(root).as_posix()
            if (
                not ALLOWED.fullmatch(name)
                or file.is_symlink()
                or not file.is_file()
                or len(files) >= MAX_FILES
            ):
                raise ValueError("Check userdata for unexpected files or links.")
            size = file.stat().st_size
            total += size
            validate_size(name, size, total)
            files[name] = file.read_bytes()
    if "config/index.yaml" not in files and "config/common.yaml" not in files:
        raise ValueError("Missing common.yaml or legacy index.yaml.")
    return files


def digest(files: dict[str, bytes]) -> str:
    """Bind a review to exact names and bytes regardless of ZIP ordering or dates."""
    key = hashlib.sha256()
    # Use a fixed filename order. Two ZIPs of the same files can carry different timestamps and
    # still describe the same settings.
    for name, data in sorted(files.items()):
        key.update(name.encode() + b"\0" + hashlib.sha256(data).digest())
    return key.hexdigest()


def pack(files: dict[str, bytes]) -> bytes:
    """Include only the portable profile, never HA storage, tokens or execution history."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in sorted(files.items()):
            archive.writestr("userdata/" + name, data)
    if out.tell() > LIMIT:
        raise ValueError("Compressed ZIP exceeds 48 MB.")
    return out.getvalue()


def unpack(data: bytes | bytearray) -> dict[str, bytes]:
    """Read selected regular files into memory. Never extract archive paths directly."""
    if not data or len(data) > LIMIT:
        raise ValueError("Choose a nonempty ZIP of at most 48 MB.")
    files = {}
    names = set()
    total = 0
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            if len(archive.infolist()) > MAX_FILES + len(FOLDERS) + 2:
                raise ValueError("Too many files.")
            for info in archive.infolist():
                raw = info.orig_filename
                if (
                    raw.casefold() in names
                    or info.flag_bits & 1
                    or info.compress_type
                    not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                    or stat.S_IFMT(info.external_attr >> 16)
                    not in (0, stat.S_IFREG, stat.S_IFDIR)
                ):
                    raise ValueError(
                        "Duplicate, encrypted or unsupported archive entry."
                    )
                names.add(raw.casefold())
                if raw in FOLDERS and info.file_size == 0:
                    continue
                if NOTE.fullmatch(raw) and info.file_size <= 64_000:
                    continue
                name = raw.removeprefix("userdata/")
                if (
                    not raw.startswith("userdata/")
                    or not ALLOWED.fullmatch(name)
                    or len(files) >= MAX_FILES
                    or stat.S_ISDIR(info.external_attr >> 16)
                ):
                    raise ValueError(
                        "Unexpected ZIP path. Check userdata/config, backgrounds and logos."
                    )
                total += info.file_size
                validate_size(name, info.file_size, total)
                files[name] = archive.read(info)
    except (
        zipfile.BadZipFile,
        EOFError,
        RuntimeError,
        zlib.error,
        NotImplementedError,
    ) as exc:
        raise ValueError("Unreadable or damaged ZIP.") from exc
    if "config/index.yaml" not in files and "config/common.yaml" not in files:
        raise ValueError("Missing userdata/config/common.yaml.")
    return files


def check_images(root: Path) -> None:
    """Decode every uploaded background, including currently unused ones."""
    for path in [*(root / "backgrounds").glob("*"), *(root / "logos").glob("*")]:
        try:
            data = schema.photo(path.name, root, path.parent.name)
            with Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "WEBP")) as image:
                if image.width * image.height > MAX_PIXELS or getattr(
                    image, "is_animated", False
                ):
                    raise ValueError("Use still backgrounds of at most 24 megapixels.")
                image.load()
        except (OSError, SyntaxError, Image.DecompressionBombError) as exc:
            raise ValueError("A background could not be decoded.") from exc


def write_tree(root: Path, files: dict[str, bytes]) -> None:
    """Build a fresh, isolated candidate from already checked relative paths."""
    for name in ("config", "backgrounds"):
        (root / name).mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_bytes(data)


def backups(folder: Path) -> list[str]:
    """Use generated IDs only. Callers cannot supply filesystem paths."""
    if folder.is_symlink():
        raise ValueError("Use local backup storage.")
    return sorted(
        (
            p.stem
            for p in folder.glob("*.zip")
            if not p.is_symlink()
            and p.is_file()
            and re.fullmatch(r"\d{8}T\d{12}Z-(?:migration|import|restore)", p.stem)
        ),
        reverse=True,
    )


def save_backup(folder: Path, files: dict[str, bytes], kind: str) -> str:
    """Verify before committing. Keep five recent changes and five pre-migration copies."""
    backups(folder)
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    key = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ-") + kind
    dest = folder / (key + ".zip")
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        candidate = Path(temp) / "copy.zip"
        candidate.write_bytes(pack(files))
        if unpack(candidate.read_bytes()) != files:
            raise ValueError("Backup verification failed.")
        candidate.replace(dest)
    group = [
        k for k in backups(folder) if k.endswith("-migration") == (kind == "migration")
    ]
    for old in group[5:]:
        (folder / (old + ".zip")).unlink(missing_ok=True)
    return key

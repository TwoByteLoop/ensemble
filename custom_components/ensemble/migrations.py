"""Forward-only, stepwise migrations for indexed YAML profiles."""

import tempfile
from pathlib import Path

import yaml

from . import profile_files as files
from . import schema
from .const import INDEXED_VERSION


def version(root: Path) -> int:
    """Validate the index before interpreting a version or touching user settings."""
    if not (root / "config/index.yaml").exists():
        return schema.flat_version(root)
    index = dict(schema.INDEX)
    index[schema.O("marks")] = bool
    doc = schema.read(root, "index", index)
    value = doc["schema_version"]
    if value < 1 or value > INDEXED_VERSION or (value > 1 and "marks" in doc):
        raise ValueError(
            "Unsupported schema_version or index keys. Check the installed release."
        )
    return value


def to_v2(root: Path) -> None:
    """Edit only the two scalar tokens. Preserve comments, quotes, ordering and line endings."""
    index = root / "config/index.yaml"
    text = index.read_bytes().decode("utf-8")
    tree = yaml.compose(text, Loader=schema.StrictLoader)
    entries = tree.value[0][1].value
    edits = []
    for key, value in entries:
        if key.value == "include_marks":
            raise ValueError(
                "Version 1 already has include_marks. Resolve the conflict in index.yaml."
            )
        if key.value == "schema_version":
            edits.append((value, "2"))
        if key.value == "marks":
            quote = key.style or ""
            edits.append((key, quote + "include_marks" + quote))
    # Change text from the end toward the beginning. Earlier character positions stay valid even
    # if a replacement makes the file longer.
    for node, replacement in reversed(edits):
        text = text[: node.start_mark.index] + replacement + text[node.end_mark.index :]
    index.write_bytes(text.encode("utf-8"))


# Add the next conversion here. Each step must advance exactly one version.
STEPS = {1: to_v2}


def prepare(root: Path) -> dict:
    """Upgrade a disposable candidate and verify its entire configuration."""
    current = version(root)
    while current < INDEXED_VERSION:
        STEPS[current](root)
        current += 1
        if version(root) != current:
            raise ValueError("Incomplete configuration migration.")
    config = schema.load(root)
    files.check_images(root)
    return config


def load(root: Path, folder: Path) -> tuple[dict, str | None]:
    """A current profile is read-only. An old profile gets one verified backup before commit."""
    try:
        if version(root) >= INDEXED_VERSION:
            return prepare(root), None
        original = files.snapshot(root)
        with tempfile.TemporaryDirectory(
            dir=root.parent, prefix=".ensemble-migration-"
        ) as temp:
            staged = Path(temp)
            files.write_tree(staged, original)
            config = prepare(staged)
            backup = files.save_backup(folder, original, "migration")
            if files.snapshot(root) != original:
                raise ValueError("Settings changed during migration. Retry.")
            # This schema step changes only index.yaml. A single rename commits it atomically.
            index = Path("config/index.yaml")
            if any(
                name != index.as_posix() and data != original.get(name)
                for name, data in files.snapshot(staged).items()
            ):
                raise ValueError("Migration changed an unexpected file.")
            (staged / index).replace(root / index)
            return config, backup
    except OSError as exc:
        raise ValueError(
            "Could not read or migrate userdata. Check storage and permissions."
        ) from exc

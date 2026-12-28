"""Stage an Ensemble update alongside an untouched backup. Never write to a live instance."""

import argparse
import json
import shutil
import tempfile
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
RELEASE = ROOT / "custom_components" / "ensemble"


class SourceLoader(yaml.SafeLoader):
    """Refuse ambiguous settings before generating a replacement."""

    def construct_mapping(self, node, deep=False):
        """Reject two settings with the same key before one silently overwrites the other."""
        result = super().construct_mapping(node, deep)
        if len(result) != len(node.value):
            raise ValueError("Duplicate keys in original profile")
        return result

    def compose_node(self, parent, index):
        """Require each setting to be written out in full before copying the profile."""
        if self.check_event(yaml.AliasEvent):
            raise ValueError("Remove YAML aliases before migration")
        return super().compose_node(parent, index)


def check_version(config: Path) -> None:
    """Check the user profile generation without modifying the source or backup."""
    index = config / "index.yaml"
    if not index.exists():
        index = config / "common.yaml"
    if not index.exists():
        raise ValueError("Unversioned settings require the original migration kit.")
    document = yaml.load(index.read_text(encoding="utf-8"), Loader=SourceLoader)
    if document["ensemble"]["schema_version"] not in (
        (1, 2) if index.name == "index.yaml" else (3,)
    ):
        raise ValueError("Unsupported profile version")


def stage(source, destination):
    """Copy code and profile separately. Publish the staging directory only once complete."""
    if source.is_symlink() or any(file.is_symlink() for file in source.rglob("*")):
        raise ValueError("Use a local copy without symbolic links")
    source = source.resolve()
    destination = destination.resolve()
    if (
        destination.exists()
        or destination.is_relative_to(source)
        or destination.is_relative_to(RELEASE)
    ):
        raise ValueError(
            "Choose an unused directory outside the original and release folders"
        )
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    if manifest["domain"] != "ensemble" or not (source / "userdata/config").is_dir():
        raise ValueError("Expected an installed Ensemble folder with userdata")
    with tempfile.TemporaryDirectory(dir=destination.parent) as temp:
        work = Path(temp)
        # Save the original code and data together. The replacement combines only the new code
        # with the old household files.
        shutil.copytree(source, work / "backup/ensemble")
        candidate = work / "candidate/custom_components/ensemble"
        shutil.copytree(
            RELEASE,
            candidate,
            ignore=shutil.ignore_patterns("userdata", "__pycache__", "*.pyc"),
        )
        shutil.copytree(source / "userdata", candidate / "userdata")
        check_version(candidate / "userdata/config")
        work.rename(destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "source", type=Path, help="Copy of your old custom_components/ensemble"
    )
    parser.add_argument(
        "destination", type=Path, help="New staging directory with an existing parent"
    )
    args = parser.parse_args()
    stage(args.source, args.destination)
    print("Backup and candidate created. Review the configuration before installing.")

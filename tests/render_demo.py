"""Generate a network-disabled demo from a known disposable HA snapshot."""

import json
import os
from pathlib import Path

from offline import render


def main():
    sample = json.loads(Path(os.environ["SNAPSHOT"]).read_bytes())
    d = sample["d"]
    d["issues"] = []
    d["revision"] = "demo"
    d["directory"] = {k: v for k, v in d["directory"].items()}
    source = Path(os.environ.get("TEST_PROFILE", "../examples/demo"))
    if "TEST_PROFILE" not in os.environ:
        assert not d["artwork"] and len(d["directory"]) == 18
        assert list(d["order"][:4]) == ["mainstay", "retreat", "study", "lounge"]
    page = render(Path("../custom_components/ensemble"), sample, source / "backgrounds")
    Path(os.environ["DEMO_OUTPUT"]).write_text(page, encoding="utf-8")


if __name__ == "__main__":
    main()

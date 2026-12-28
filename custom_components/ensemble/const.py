"""Product constants. Household page IDs live in the profile."""

from pathlib import Path

from ._version import VERSION

DOMAIN = "ensemble"
ROOT = Path(__file__).parent
# Only this folder belongs to the user. Keep hacs.json in sync with its name.
DATA = ROOT / "userdata"
# The generated version changes the browser address after an upgrade, so the client can request
# the matching card.
JS_URL = f"/ensemble-assets/ensemble-card.js?v={VERSION}"
UPDATED = "ensemble_updated"
SCHEMA_VERSION = 3
INDEXED_VERSION = 2
HISTORY_LIMIT = 50

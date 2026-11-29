#!/usr/bin/env bash
# One-time setup of the public GitHub repo: labels and Discussions. Run by a maintainer with gh signed in.
#   bash .github/setup-repo.sh [owner/repo]
set -euo pipefail
REPO="${1:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}"
python3 - "$REPO" <<'PY'
import subprocess, sys, yaml
repo = sys.argv[1]
for l in yaml.safe_load(open(".github/labels.yml", encoding="utf8")):
    subprocess.run(["gh", "label", "create", l["name"], "--repo", repo, "--color", l["color"], "--description", l["description"], "--force"], check=True)
PY
gh repo edit "$REPO" --enable-discussions
echo "Labels done. Discussions are on."
echo "GitHub has no API to create Discussion categories. In Settings > Discussions, create:"
echo "  Announcements (announcement), Q&A (question and answer), Ideas (open),"
echo "  Translations (open), Show and tell (open), Safety and data (open)."
echo "The forms in .github/DISCUSSION_TEMPLATE/ match the Ideas and Translations slugs."

"""Builds docs/ACCEPTANCE.md from the acceptance evidence.

  python -I scripts/acceptance-report.py <acc-33.json> <acc-35.json> <mission-control.json> <extra.json> <out.md>

- acc-33/acc-35: the emulator acceptance walk (app/tool/acceptance.py) on Android 13 and 15.
- mission-control.json: the live Mission control and PILOT check against production.
- extra.json: rows proved by other checks (emulator matrix cells, agents, backend), and rows that
  need the owner's phone (a real Google account, a Play purchase).
Screenshots are kept in the private operations repo (they can show the review account).
"""
import json
import sys

acc33, acc35, mc, extra, out = sys.argv[1:6]
load = lambda p: json.load(open(p, encoding="utf8"))
a33, a35 = {r["id"]: r for r in load(acc33)}, {r["id"]: r for r in load(acc35)}
rows = []
for rid in list(a33) + [k for k in a35 if k not in a33]:
    r33, r35 = a33.get(rid), a35.get(rid)
    base = r33 or r35
    both = [x for x in (r33, r35) if x]
    status = "Pass" if all(x["status"] == "Pass" for x in both) else "Fail"
    saw = " / ".join(f"API {lv}: {x['saw']}" for lv, x in (("33", r33), ("35", r35)) if x)
    shot = " ; ".join(f"api{lv}/{x['screenshot']}" for lv, x in (("33", r33), ("35", r35)) if x)
    rows.append({"id": rid, "area": base["area"], "what": base["what"], "how": "Emulator walk, release build, Android 13 and 15", "status": status, "saw": saw, "screenshot": shot})
for r in load(mc):
    rows.append({**r, "how": "Live, production, as the owner (read-only; no card confirmed)", "screenshot": "-"})
for r in load(extra):
    rows.append(r)

counts = {}
for r in rows:
    counts[r["status"]] = counts.get(r["status"], 0) + 1
esc = lambda s: str(s).replace("|", "\\|").replace("\n", " ")
lines = [
    "# Kabinet v2.0 acceptance",
    "",
    "Every item used the way a person would: the release build on Android emulators (13 and 15), Mission control and PILOT live against production, and the agents' real runs. "
    "Each row says what was done, what was seen and where the screenshot is. Screenshots are in the private operations repo, `acceptance/<run>/`, because some show the review account.",
    "",
    "| Result | Rows |",
    "| --- | ---: |",
    *[f"| {k} | {v} |" for k, v in sorted(counts.items())],
    "",
    "| ID | Area | Item | How | Result | What was seen | Screenshot |",
    "| --- | --- | --- | --- | --- | --- | --- |",
]
for r in rows:
    lines.append(f"| {r['id']} | {esc(r['area'])} | {esc(r['what'])} | {esc(r['how'])} | **{r['status']}** | {esc(r['saw'])[:420]} | {esc(r['screenshot'])} |")
open(out, "w", encoding="utf8", newline="\n").write("\n".join(lines) + "\n")
print(counts)

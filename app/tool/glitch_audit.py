"""Glitch audit: opens the installed app every way a user can and records what happens.

Unlike emulator_e2e.py this asserts nothing. For every launch path, tab, screen and notification
type it records screenshots (0.5 s and 3 s after the start), a short screen recording, which
screen it landed on, how many MainActivity instances exist, any permission dialog, and the
notifications Android shows (channel, icon, group). The result is audit.json plus the media in
the output folder; docs/GLITCH_AUDIT.md is written from it.

Usage: python3 glitch_audit.py <fixtures dir> <output dir>
  env APK (the build to audit), REVIEWER_EMAIL, REVIEWER_CODE, API_BASE, FUNC_URL, FUNC_KEY
"""
import json
import os
import re
import sys
import time
import traceback
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
import emulator_e2e as e  # noqa: E402  (reuses the tested helpers: dump, find, tap, sign-in)

PKG = e.PKG
OUT = e.OUT
APK = os.environ.get("APK", "")
results = []


def landed():
    """A short name for the screen on top, from its visible text."""
    root = e.dump()
    pkgs = {n.get("package") or "" for n in root.iter("node")}
    if any("permissioncontroller" in p for p in pkgs):
        return "permission dialog"
    if PKG not in pkgs:
        return "not Kabinet: " + ",".join(sorted(p for p in pkgs if p)[:3])
    checks = [
        ("welcome", r"Check every medicine before your family takes it"),
        ("camera: side step", r"Now the side with the NAFDAC number"),
        ("camera: front step", r"Snap the front of the pack"),
        ("camera: photo review", r"Is the photo clear"),
        ("why reminders", r"Reminders need notifications"),
        ("dose screen", r"Time for a dose"),
        ("first check prompt", r"Check your first medicine"),
        ("storage error", r"couldn't open your saved data"),
        ("sign in again", r"Sign in again"),
        ("join family", r"Join .*family|invite"),
        ("today", r"Doses today|^Today$|Snap a medicine"),
    ]
    for name, rx in checks:
        if e.find(rx, root) is not None:
            return name
    return "unknown"


def main_activities():
    acts = e.adb("shell", "dumpsys", "activity", "activities").decode(errors="ignore")
    return len(set(re.findall(r"ActivityRecord\{(\w+) u0 " + re.escape(PKG) + r"/\.MainActivity", acts)))


def tasks():
    acts = e.adb("shell", "dumpsys", "activity", "recents").decode(errors="ignore")
    return len(re.findall(r"Recent #\d+: Task\{[^}]*" + re.escape(PKG), acts))


def record(name, start_cmd, wait=3.0, video=True):
    """Runs start_cmd, then screenshots at 0.5 s and wait s, with a screen recording alongside."""
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    entry = {"path": name}
    rec = None
    try:
        if video:
            e.adb("shell", "rm", "-f", f"/sdcard/{slug}.mp4")
            import subprocess
            rec = subprocess.Popen(["adb", "shell", "screenrecord", "--time-limit", "8", f"/sdcard/{slug}.mp4"])
            time.sleep(0.5)
        t0 = time.time()
        start_cmd()
        time.sleep(0.5)
        e.screenshot(f"{slug}-0.5s")
        entry["at_0_5s"] = landed()
        time.sleep(max(0.0, wait - (time.time() - t0)))
        e.screenshot(f"{slug}-{wait:g}s")
        entry["landed"] = landed()
        entry["main_activities"] = main_activities()
        entry["kabinet_tasks"] = tasks()
    except Exception as ex:  # an audit records failures, it does not stop on them
        entry["error"] = f"{type(ex).__name__}: {ex}"
        traceback.print_exc()
    finally:
        if rec is not None:
            rec.wait(timeout=20)
            e.adb("pull", f"/sdcard/{slug}.mp4", os.path.join(OUT, f"{slug}.mp4"))
    e.note(f"AUDIT {json.dumps(entry)}")
    results.append(entry)
    return entry


def icon():
    e.adb("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1")


def home():
    e.adb("shell", "input", "keyevent", "3")
    time.sleep(1.5)


def notifications_snapshot(label):
    """What Android shows: channel, small icon, group, flags, visibility, for every Kabinet notification."""
    raw = e.adb("shell", "dumpsys", "notification", "--noredact").decode(errors="ignore")
    items = []
    for block in raw.split("NotificationRecord(")[1:]:
        if f"pkg={PKG}" not in block[:300]:
            continue
        items.append({
            "id": (re.search(r"id=(-?\d+)", block) or [None, ""])[1],
            "channel": (re.search(r"channel=(\S+)", block) or re.search(r"mChannelId=(\S+)", block) or [None, ""])[1],
            "icon": (re.search(r"icon=Icon\(([^)]*)\)", block) or [None, ""])[1][:80],
            "group": (re.search(r"groupKey=(\S+)", block) or [None, ""])[1][-40:],
            "visibility": (re.search(r"vis=(\w+)", block) or [None, ""])[1],
            "title": (re.search(r"android\.title=String \((.*?)\)", block) or [None, ""])[1][:60],
        })
    own = raw[raw.find(f"AppSettings: {PKG}"):] if f"AppSettings: {PKG}" in raw else ""
    own = own[:own.find("AppSettings:", 20)] if own.find("AppSettings:", 20) > 0 else own[:20000]
    channels = re.findall(r"NotificationChannel{mId='([^']+)', mName=([^,]+), .*?mImportance=(d)", own)
    snap = {"label": label, "notifications": items, "channels": [{"id": c[0], "name": c[1], "importance": c[2]} for c in channels]}
    e.note(f"NOTIFICATIONS {json.dumps(snap)}")
    return snap


def shade_screenshot(name):
    e.adb("shell", "cmd", "statusbar", "expand-notifications")
    time.sleep(1.5)
    e.screenshot(name)
    e.adb("shell", "cmd", "statusbar", "collapse")
    time.sleep(0.8)


def test_push():
    url, key = os.environ.get("FUNC_URL"), os.environ.get("FUNC_KEY")
    if not url or not key:
        return {"skipped": "no FUNC_URL"}
    req = urllib.request.Request(f"{url}/api/agent-trigger", data=json.dumps({"agent": "test-push"}).encode(), headers={"x-functions-key": key, "Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def main():
    notes = {}
    e.adb("logcat", "-c")
    if APK:
        e.adb("uninstall", PKG)
        e.adb("install", APK, check=True)
        e.note(f"installed {os.path.basename(APK)}")
    # Fresh install: permissions are NOT granted up front, so any prompt the app shows is visible.

    record("first launch from the icon (fresh install)", icon, wait=4)
    record("second icon tap while open", icon)
    # Onboarding, as a user would do it.
    try:
        e.tap(r"^Continue$", scroll=True)
        time.sleep(1)
        notes["after_continue"] = landed()
        e.screenshot("onboarding-after-continue")
        e.tap(r"^Not now$", scroll=True)
        notes["after_permissions_not_now"] = landed()
        e.screenshot("onboarding-first-check")
        e.tap(r"^Not now$", scroll=True)
        notes["after_not_now"] = landed()
    except Exception as ex:
        notes["onboarding_error"] = str(ex)

    # Every tab and the Snap button.
    for tab in ["Today", "Cabinet", "Alerts", "Family"]:
        record(f"tab {tab}", lambda t=tab: e.tap(rf"^{t}", timeout=20), wait=2, video=False)
    record("snap button", e.tap_snap, wait=3)
    if landed() == "permission dialog":
        notes["camera_prompt_after_snap_tap"] = True
        e.tap(r"^While using the app$")
        time.sleep(2)
    # How many system Back presses does it take to leave the camera? (one is right)
    presses = 0
    for presses in range(1, 4):
        e.adb("shell", "input", "keyevent", "4")
        time.sleep(1.5)
        if not landed().startswith("camera"):
            break
    notes["back_presses_to_leave_camera"] = presses
    e.screenshot("after-back-from-camera")

    # Sign in (the reviewer account) so reminders, packs and pushes exist.
    try:
        e.sign_in_and_add_child()
        e.tap(r"^Today", timeout=30)
        e.push_photo("green-front.png")
        e.snap_from_gallery("green-front.png", person=e.CHILD)
        e.tap(r"^Add to cabinet$", scroll=True)
        e.tap(r"^Save$", scroll=True)
        time.sleep(4)
        notes["after_save"] = landed()
        e.screenshot("after-save")
        if notes["after_save"] == "why reminders":
            e.tap(r"^Turn on reminders$")
            time.sleep(2)
            notes["system_prompt_after_why_screen"] = landed() == "permission dialog"
            e.screenshot("notification-permission-prompt")
            e.tap(r"^Allow$")
            time.sleep(2)
        notes["after_reminders_on"] = landed()
    except Exception as ex:
        notes["signin_error"] = f"{type(ex).__name__}: {ex}"
        traceback.print_exc()
    pack_id = None
    try:
        pack_id = e.api_pack_id(e.CHILD)
    except Exception as ex:
        notes["pack_id_error"] = str(ex)

    # The camera opening by itself: take the front photo, leave Snap with Back, reopen the app.
    try:
        e.tap(r"^Today", timeout=20)
        e.tap_snap()
        e.wait_for(r"Snap the front of the pack", timeout=30)
        time.sleep(2)
        e.tap(r"^Take photo$")
        e.wait_for(r"Is the photo clear", timeout=30)
        e.tap(r"^Use this photo$")
        e.wait_for(r"Now the side with the NAFDAC number", timeout=30)
        for _ in range(3):
            e.adb("shell", "input", "keyevent", "4")
            time.sleep(1.2)
        notes["after_leaving_snap_with_back"] = landed()
    except Exception as ex:
        notes["camera_setup_error"] = f"{type(ex).__name__}: {ex}"

    e.adb("shell", "am", "force-stop", PKG)
    record("icon after force stop (front photo taken, Snap left with Back)", icon, wait=4)
    home()
    record("icon from home (warm)", icon)
    home()
    if pack_id:
        record("dose notification tap (warm)", lambda: e.adb("shell", "am", "start", "-n", f"{PKG}/.LaunchActivity", "-a", "SELECT_NOTIFICATION", "--es", "payload", f"dose:{pack_id}", "--ei", "notificationId", "1"))
        e.adb("shell", "input", "keyevent", "4")
        time.sleep(1.5)
        notes["back_from_dose_screen"] = landed()
        e.adb("shell", "am", "force-stop", PKG)
        record("dose notification tap (cold)", lambda: e.adb("shell", "am", "start", "-n", f"{PKG}/.LaunchActivity", "-a", "SELECT_NOTIFICATION", "--es", "payload", f"dose:{pack_id}", "--ei", "notificationId", "1"), wait=4)
    home()
    record("widget tap", lambda: e.adb("shell", "am", "start", "-n", f"{PKG}/.LaunchActivity", "-f", "0x10000000"))
    home()
    record("invite link", lambda: e.adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", "kabinet://join/audit-test-token"))
    e.adb("shell", "input", "keyevent", "4")
    home()

    # Notifications: a real server push (alerts channel), then what Android shows for it.
    try:
        notes["test_push"] = {k: v for k, v in test_push().items() if k in ("sent", "devices")}
        time.sleep(15)
        notes["notifications_after_push"] = notifications_snapshot("after test push")
        shade_screenshot("shade-after-push")
    except Exception as ex:
        notes["push_error"] = str(ex)
    notes["notifications_now"] = notifications_snapshot("end of audit")

    e.adb("shell", "am", "force-stop", PKG)
    if APK:
        e.adb("install", "-r", APK, check=True)
        record("icon after update", icon, wait=4)
    e.adb("reboot")
    e.boot_completed()
    time.sleep(15)
    record("icon after reboot", icon, wait=5)

    bad = e.check_logcat()
    notes["crash_lines"] = bad[:20]
    with open(os.path.join(OUT, "audit.json"), "w", encoding="utf-8") as f:
        json.dump({"paths": results, "notes": notes}, f, indent=2)
    e.note("audit done")


if __name__ == "__main__":
    main()

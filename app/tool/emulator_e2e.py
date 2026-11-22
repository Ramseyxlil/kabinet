"""Drives the RELEASE app on an emulator through the accessibility tree (uiautomator + adb).

Flow: first run without an account -> green and amber checks from gallery photos,
then sign in with the Play reviewer account, add a child aged 1 to 5, save a paracetamol
syrup, and check a cold and flu syrup that also contains paracetamol -> red.
A screenshot of each verdict is saved to the output folder.

Usage: python emulator_e2e.py <fixtures dir> <output dir>   (env REVIEWER_CODE)
"""
import os
import re
import json
import subprocess
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET

PKG = "com.stonfagames.kabinet"
FIX, OUT = sys.argv[1], sys.argv[2]
CODE = os.environ["REVIEWER_CODE"]
os.makedirs(OUT, exist_ok=True)
log = []


def adb(*args, check=False):
    r = subprocess.run(["adb", *args], capture_output=True)
    if check and r.returncode:
        raise RuntimeError(r.stderr.decode(errors="ignore"))
    return r.stdout


def note(msg):
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    print(line, flush=True)
    log.append(line)


def dump():
    for _ in range(3):
        adb("shell", "uiautomator", "dump", "/sdcard/ui.xml")
        raw = adb("shell", "cat", "/sdcard/ui.xml").decode("utf-8", errors="ignore")
        i = raw.find("<hierarchy")
        if i >= 0:
            try:
                return ET.fromstring(raw[i:])
            except ET.ParseError:
                pass
        time.sleep(1)
    return ET.fromstring("<hierarchy/>")


def center(n):
    a, b, c, d = map(int, re.findall(r"\d+", n.get("bounds")))
    return (a + c) // 2, (b + d) // 2


def labels(n):
    # Flutter puts a text field's label in the hint attribute; the class lets us find fields by type.
    return [(n.get("text") or ""), (n.get("content-desc") or ""), (n.get("hint") or ""), (n.get("class") or "")]


def find(pattern, root=None):
    root = root if root is not None else dump()
    rx = re.compile(pattern, re.I | re.S)
    for n in root.iter("node"):
        if any(rx.search(x) for x in labels(n) if x):
            a, b, c, d = map(int, re.findall(r"\d+", n.get("bounds")))
            if c > a and d > b:
                return n
    return None


def screenshot(name):
    with open(os.path.join(OUT, f"{name}.png"), "wb") as f:
        f.write(adb("exec-out", "screencap", "-p"))
    note(f"screenshot {name}")


def handle_system_dialogs(root):
    # The emulator's own apps sometimes freeze on a slow CI machine; wait them out.
    if find(r"isn't responding", root) is not None:
        n = find(r"^Wait$", root)
        if n is not None:
            x, y = center(n)
            adb("shell", "input", "tap", str(x), str(y))
            note("system dialog: an emulator app was not responding, tapped Wait")
            time.sleep(1)
            return True
    for p in [r"^While using the app$", r"^Allow$", r"^Only this time$"]:
        n = find(p, root)
        if n is not None:
            x, y = center(n)
            adb("shell", "input", "tap", str(x), str(y))
            note(f"system dialog: tapped {p}")
            time.sleep(1)
            return True
    return False


def swipe_up():
    adb("shell", "input", "swipe", "540", "1700", "540", "700", "300")
    time.sleep(0.8)


def wait_for(pattern, timeout=60, scroll=False):
    end = time.time() + timeout
    while time.time() < end:
        root = dump()
        n = find(pattern, root)
        if n is not None:
            return n
        if handle_system_dialogs(root):
            continue
        if scroll:
            swipe_up()
        else:
            time.sleep(1)
    screenshot(f"fail-{re.sub(r'[^a-z0-9]+', '-', pattern.lower())[:40]}")
    with open(os.path.join(OUT, "last-ui.xml"), "wb") as f:
        f.write(ET.tostring(dump()))
    raise TimeoutError(f"not found: {pattern}")


def tap(pattern, timeout=40, scroll=False):
    n = wait_for(pattern, timeout, scroll)
    x, y = center(n)
    adb("shell", "input", "tap", str(x), str(y))
    note(f"tap {pattern}")
    time.sleep(1.2)


def type_text(s):
    adb("shell", "input", "text", s.replace(" ", "%s"))
    time.sleep(0.5)


def push_photo(file):
    dest = f"/sdcard/Pictures/{int(time.time())}-{file}"
    adb("push", os.path.join(FIX, file), dest, check=True)
    adb("shell", "content", "call", "--method", "scan_volume", "--uri", "content://media", "--arg", "external_primary")
    adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", f"file://{dest}")
    time.sleep(3)


def pick_newest_photo():
    """System photo picker: tap the first (newest) photo in the grid."""
    # Only grid items ("Photo taken on ..."), never the "Photos" or "Albums" tabs.
    end = time.time() + 40
    n = None
    while time.time() < end and n is None:
        root = dump()
        n = find(r"^Photo taken|^Image taken", root)
        if n is None:
            tab = find(r"^Photos$", root)
            if tab is not None:
                tx, ty = center(tab)
                adb("shell", "input", "tap", str(tx), str(ty))
            time.sleep(2)
    if n is None:
        screenshot("fail-photo-picker")
        raise TimeoutError("no photo in the picker")
    x, y = center(n)
    adb("shell", "input", "tap", str(x), str(y))
    note("picked newest photo")
    time.sleep(1.5)
    # Some picker versions need a confirm tap.
    root = dump()
    for p in [r"^Add$", r"^Done$", r"^Select$"]:
        b = find(p, root)
        if b is not None:
            bx, by = center(b)
            adb("shell", "input", "tap", str(bx), str(by))
            time.sleep(1)


def snap_from_gallery(photo, person=None):
    push_photo(photo)
    tap(r"^Snap a medicine$|^Snap\s*Tab 3", scroll=True)
    wait_for(r"Snap the front of the pack")
    tap(r"^Choose from gallery$")
    pick_newest_photo()
    tap(r"^Use this photo$", timeout=30)
    tap(r"Skip, the front shows everything", timeout=30)
    wait_for(r"Check what we read", timeout=90)
    tap(r"^Looks right$", scroll=True)
    wait_for(r"Who is this medicine for")
    if person:
        tap(rf"^{person}\b", scroll=True)
    else:
        tap(r"^Just checking the medicine$", scroll=True)
    return wait_for(r"^(GREEN|AMBER|RED)\b|Registered and in date|We could not confirm this one|Do not take this", timeout=120)


def push_test():
    """Asks the backend to push to the reviewer's devices and waits for it in the notification shade."""
    url, key = os.environ.get("FUNC_URL"), os.environ.get("FUNC_KEY")
    if not url or not key:
        note("push test skipped: FUNC_URL or FUNC_KEY not set")
        return None
    req = urllib.request.Request(f"{url}/api/agent-trigger", data=json.dumps({"agent": "test-push"}).encode(),
                                 headers={"x-functions-key": key, "content-type": "application/json"}, method="POST")
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=60) as r:
        res = json.loads(r.read())
    note(f"test push requested: {res}")
    adb("shell", "cmd", "statusbar", "expand-notifications")
    end = t0 + 90
    while time.time() < end:
        if find(r"Kabinet test notification|Push works") is not None:
            secs = round(time.time() - t0, 1)
            note(f"push arrived on the emulator in {secs}s")
            screenshot("08-push")
            adb("shell", "cmd", "statusbar", "collapse")
            return secs
        time.sleep(1)
    screenshot("fail-push")
    adb("shell", "cmd", "statusbar", "collapse")
    return None


def verdict_of(node):
    text = " ".join(labels(node)).upper()
    return "green" if "GREEN" in text or "REGISTERED AND IN DATE" in text else "red" if "RED" in text or "DO NOT TAKE" in text else "amber"


def main():
    adb("shell", "pm", "grant", PKG, "android.permission.CAMERA")
    adb("shell", "pm", "grant", PKG, "android.permission.POST_NOTIFICATIONS")
    adb("shell", "am", "start", "-n", f"{PKG}/.MainActivity")
    note("launched release app")

    wait_for(r"Check every medicine before your family takes it", timeout=90)
    screenshot("00-welcome")
    tap(r"^Continue$", scroll=True)
    tap(r"^Not now$")
    wait_for(r"Check your first medicine")

    v = snap_from_gallery("green-front.png")
    screenshot("01-verdict-green")
    results = {"green": verdict_of(v)}
    tap(r"^How to take it$", scroll=True)
    wait_for(r"What the voice note says", timeout=60)
    screenshot("02-how-to-take")
    adb("shell", "input", "keyevent", "4")
    time.sleep(1)
    tap(r"^Done$")  # close the verdict (X button tooltip)

    v = snap_from_gallery("amber-front.png")
    results["amber"] = verdict_of(v)
    screenshot("03-verdict-amber")
    tap(r"^Done$")

    # Sign in with the reviewer account by adding a family member.
    tap(r"^Family", timeout=30)
    tap(r"^Add a person$", scroll=True)
    tap(r"Email address|android\.widget\.EditText", timeout=30)
    type_text("play-reviewer@example.com")
    tap(r"^Send code$")
    wait_for(r"Enter the code", timeout=60)
    type_text(CODE)
    # Consent is asked once per account; a repeat run on the same account goes straight to the form.
    n = wait_for(r"Your health details|^Age group$", timeout=60)
    if re.search(r"Your health details", " ".join(labels(n))):
        screenshot("04-consent")
        tap(r"I agree that Kabinet can store", scroll=True)
        tap(r"^I agree$", scroll=True)
    else:
        note("consent already given on this account")
    wait_for(r"Age group", timeout=60)
    n = find(r"Name or nickname") or find(r"android\.widget\.EditText")
    if n is not None:
        x, y = center(n)
        adb("shell", "input", "tap", str(x), str(y))
    type_text("Tobi")
    adb("shell", "input", "keyevent", "111")
    tap(r"^1 to 5 years$")
    tap(r"^Continue$", scroll=True)
    wait_for(r"Conditions", timeout=60)
    tap(r"^Save$", scroll=True)
    time.sleep(3)
    note("signed in as reviewer and added Tobi (1 to 5)")

    tap(r"^Today", timeout=30)
    snap_from_gallery("red-para-syrup.png", person="Tobi")
    screenshot("05-first-paracetamol")
    tap(r"^Add to cabinet$", scroll=True)
    tap(r"^Save$", scroll=True)
    time.sleep(4)

    v = snap_from_gallery("red-cold-syrup.png", person="Tobi")
    results["red"] = verdict_of(v)
    screenshot("06-verdict-red")
    wait_for(r"already has a medicine with paracetamol", timeout=20, scroll=True)
    screenshot("07-verdict-red-reason")

    results["push_seconds"] = push_test()

    note(f"results {results}")
    with open(os.path.join(OUT, "results.txt"), "w") as f:
        f.write("\n".join(log) + "\n" + str(results) + "\n")
    if {k: results[k] for k in ("green", "amber", "red")} != {"green": "green", "amber": "amber", "red": "red"} or results["push_seconds"] is None:
        sys.exit(1)


if __name__ == "__main__":
    try:
        main()
    finally:
        with open(os.path.join(OUT, "log.txt"), "w") as f:
            f.write("\n".join(log))

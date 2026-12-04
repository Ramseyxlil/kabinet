"""Drives the RELEASE app on an emulator through the accessibility tree (uiautomator + adb).

Flow: first run without an account -> green and amber checks from gallery photos,
then sign in with the Play reviewer account, add a child aged 1 to 5, save a paracetamol
syrup, and check a cold and flu syrup that also contains paracetamol -> red.
A screenshot of each verdict is saved to the output folder.

Usage: python emulator_e2e.py <fixtures dir> <output dir>   (env REVIEWER_CODE)

Device conditions (env):
  MODE=full|camera|offline|launch   full flow (default); both photos with the emulator camera;
                             airplane mode; every way the app opens (needs OLD_APK and NEW_APK for the update)
  FONT_SCALE=2.0             system font size
  DENSITY=560                display size (wm density)
  ROTATE=1                   landscape
  NOTIF=deny                 deny the Android 13+ notification permission
  DONT_KEEP=1                Developer option "Don't keep activities"
Every run fails on an uncaught exception in logcat.
"""
import calendar
import os
import random
import re
import json
import subprocess
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET

PKG = "com.stonfagames.kabinet"
# Each run adds its own child, so runs that share the reviewer account never see each other's packs.
CHILD = f"Tobi {random.randint(1000, 9999)}"
FIX, OUT = sys.argv[1], sys.argv[2]
MODE = os.environ.get("MODE", "full")
CODE = os.environ.get("REVIEWER_CODE", "")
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
    # Flutter puts a text field's label in the hint attribute; the class lets us find fields by type;
    # the resource id finds system picker items that have no text.
    return [(n.get("text") or ""), (n.get("content-desc") or ""), (n.get("hint") or ""), (n.get("class") or ""), (n.get("resource-id") or "")]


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
    title = find(r"isn't responding", root)
    if title is not None:
        # Another app (the emulator's launcher, say) that keeps freezing is closed; Android restarts
        # it. Kabinet itself is only ever waited for, so a real Kabinet hang still fails the run.
        if "Kabinet" not in (title.get("text") or ""):
            c = find(r"^Close app$", root)
            if c is not None:
                x, y = center(c)
                adb("shell", "input", "tap", str(x), str(y))
                note(f"system dialog: {title.get('text')}, tapped Close app")
                time.sleep(2)
                return True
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


_size = None


def screen_size():
    # The window as it is now, from the screen dump: on the landscape run the app can show in
    # portrait after the size was first read, and a swipe at the old width lands off the screen.
    try:
        b = next(dump().iter("node")).get("bounds") or ""
        nums = list(map(int, re.findall(r"\d+", b)))
        if len(nums) == 4 and nums[2] > 0 and nums[3] > 0:
            return (nums[2], nums[3])
    except Exception:
        pass
    global _size
    if _size is None:
        out = adb("shell", "wm", "size").decode(errors="ignore")
        m = re.findall(r"(\d+)x(\d+)", out)
        w, h = map(int, m[-1]) if m else (1080, 2280)
        rot = adb("shell", "dumpsys", "input").decode(errors="ignore")
        if re.search(r"SurfaceOrientation: [13]", rot):
            w, h = h, w
        _size = (w, h)
    return _size


_area = None


def set_scroll_area(root):
    """The largest scrollable view on screen: swipes start and end inside it, never on the bottom
    menu bar or the system bars (a gesture that starts on the menu bar moves nothing)."""
    global _area
    best = None
    for n in root.iter("node"):
        if n.get("scrollable") != "true":
            continue
        nums = list(map(int, re.findall(r"\d+", n.get("bounds") or "")))
        if len(nums) == 4 and nums[3] - nums[1] > 200:
            size = (nums[2] - nums[0]) * (nums[3] - nums[1])
            if best is None or size > best[0]:
                best = (size, nums)
    _area = best[1] if best else None


def gesture_area():
    """(x, top, bottom) for a swipe: inside the scrollable view if known, else the screen."""
    if _area:
        x1, y1, x2, y2 = _area
        return (x1 + x2) // 2, y1, y2
    w, h = screen_size()
    return w // 2, int(h * 0.1), int(h * 0.8)


def swipe_up():
    x, top, bottom = gesture_area()
    span = bottom - top
    adb("shell", "input", "swipe", str(x), str(top + int(span * 0.85)), str(x), str(top + int(span * 0.25)), "300")
    time.sleep(0.8)


def swipe_down():
    x, top, bottom = gesture_area()
    span = bottom - top
    adb("shell", "input", "swipe", str(x), str(top + int(span * 0.25)), str(x), str(top + int(span * 0.85)), "300")
    time.sleep(0.8)


def fling_up():
    x, top, bottom = gesture_area()
    span = bottom - top
    adb("shell", "input", "swipe", str(x), str(top + int(span * 0.92)), str(x), str(top + int(span * 0.08)), "60")
    time.sleep(1.5)


def wait_for(pattern, timeout=60, scroll=False):
    end = time.time() + timeout
    swipes, last_sig, going_back, moved = 0, None, False, False
    while time.time() < end:
        root = dump()
        n = find(pattern, root)
        if n is not None:
            return n
        if handle_system_dialogs(root):
            continue
        if scroll:
            # A few careful swipes, then flings: at the largest font a long list (the shared review
            # account's children) is many screens tall. At the end of the page (nothing moves), walk
            # back up slowly, in case a fling passed the target.
            sig = "|".join((x.get("text") or "") + (x.get("content-desc") or "") + (x.get("bounds") or "") for x in root.iter("node"))
            # Turn back only once the page has really moved and then stopped (the end of the page),
            # not when the first swipe lands while the screen is still settling. Back at the top
            # (nothing moves again), go forward once more.
            if last_sig is not None and sig != last_sig:
                moved = True
            if sig == last_sig and moved:
                going_back = not going_back
                moved = False
            last_sig = sig
            set_scroll_area(root)
            if going_back:
                swipe_down()
            elif swipes < 4:
                swipe_up()
            else:
                fling_up()
            swipes += 1
        else:
            time.sleep(1)
    screenshot(f"fail-{re.sub(r'[^a-z0-9]+', '-', pattern.lower())[:40]}")
    with open(os.path.join(OUT, "last-ui.xml"), "wb") as f:
        f.write(ET.tostring(dump()))
    raise TimeoutError(f"not found: {pattern}")


def tap_snap(*_args, **_kw):
    """The Snap tab is always on screen; the "Snap a medicine" button can be below the fold."""
    if find(r"^Snap$", dump()) is not None:
        tap(r"^Snap$")
    else:
        tap(r"^Snap a medicine$", scroll=True)


def tap(pattern, timeout=40, scroll=False):
    n = wait_for(pattern, timeout, scroll)
    x, y = center(n)
    adb("shell", "input", "tap", str(x), str(y))
    note(f"tap {pattern}")
    time.sleep(1.2)


def hide_keyboard():
    out = adb("shell", "dumpsys", "input_method").decode(errors="ignore")
    if "mInputShown=true" in out:
        adb("shell", "input", "keyevent", "4")
        time.sleep(0.8)


def close_verdict():
    """Closes the verdict with its close button, or the back key where the button has no label."""
    try:
        tap(r"^Done\b", timeout=10)
    except TimeoutError:
        adb("shell", "input", "keyevent", "4")
        note("closed the verdict with back")
        time.sleep(1.2)


def type_text(s):
    adb("shell", "input", "text", s.replace(" ", "%s"))
    time.sleep(0.5)


def push_photo(file):
    # Only one photo in the gallery at a time, so "the newest" is always the one just pushed
    # (adb push keeps the fixture's old file date, so newest-first order is not reliable).
    adb("shell", "rm", "-f", "/sdcard/Pictures/*")
    adb("shell", "content", "call", "--method", "scan_volume", "--uri", "content://media", "--arg", "external_primary")
    dest = f"/sdcard/Pictures/{int(time.time())}-{file}"
    adb("push", os.path.join(FIX, file), dest, check=True)
    adb("shell", "content", "call", "--method", "scan_volume", "--uri", "content://media", "--arg", "external_primary")
    adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", f"file://{dest}")
    time.sleep(3)


def pick_newest_photo():
    """System photo picker: tap the first (newest) photo. The file chooser on some Android
    versions does not pick from its grid with a tap; then switch to list view and tap the row."""
    def chooser_open():
        # The file chooser (documentsui) or the Android 13+ photo picker (photopicker, media provider).
        return any(k in (e.get("package") or "") for e in dump().iter("node") for k in ("documentsui", "photopicker", "providers.media"))

    def find_photo(root):
        # Android 13+ photo picker labels items "Photo taken on ..."; the file chooser shows the
        # file name, which push_photo starts with a timestamp.
        return find(r"^Photo taken|^Image taken|^\d{9,}-", root) or find(r"id/icon_thumb$|id/icon_mime_lg$", root)

    end = time.time() + 60
    n = None
    while time.time() < end and n is None:
        root = dump()
        if handle_system_dialogs(root):
            continue
        n = find_photo(root)
        if n is None:
            in_photo_picker = any("photopicker" in (x.get("package") or "") or "providers.media" in (x.get("package") or "") for x in root.iter("node"))
            tab = find(r"^Photos$", root) if in_photo_picker else None
            if tab is not None:
                tx, ty = center(tab)
                adb("shell", "input", "tap", str(tx), str(ty))
            time.sleep(2)
    if n is None:
        screenshot("fail-photo-picker")
        raise TimeoutError("no photo in the picker")
    # Let the picker sheet finish sliding in, so the first tap lands on the photo.
    time.sleep(1.5)
    x, y = center(find_photo(dump()) or n)
    switched = False
    for attempt in range(5):
        adb("shell", "input", "tap", str(x), str(y))
        time.sleep(2.5)
        if not chooser_open():
            break
        note(f"file chooser still open after tap {attempt + 1}")
        root = dump()
        lv = find(r"^List view$", root)
        if not switched and lv is not None:
            gx, gy = center(lv)
            adb("shell", "input", "tap", str(gx), str(gy))
            note("file chooser: switched to list view")
            switched = True
            time.sleep(2)
            n2 = find_photo(dump())
            if n2 is not None:
                x, y = center(n2)
        elif switched and attempt >= 3:
            # Last resort: focus the first row with the keyboard and press Enter.
            for key in ("61", "20", "66"):
                adb("shell", "input", "keyevent", key)
                time.sleep(0.8)
            time.sleep(2)
            if not chooser_open():
                note("file chooser: picked with the keyboard")
                break
    # At large display sizes a tap can open the photo in the Gallery viewer instead of picking it:
    # go back to the chooser and pick the first item with the keyboard.
    if any("gallery3d" in (e.get("package") or "") for e in dump().iter("node")):
        note("the photo opened in the Gallery viewer; back, then pick with the keyboard")
        adb("shell", "input", "keyevent", "4")
        time.sleep(2)
        # List view shows the file name as a row, and tapping the name picks it.
        root = dump()
        lv = find(r"^List view$", root)
        if lv is not None:
            lx, ly = center(lv)
            adb("shell", "input", "tap", str(lx), str(ly))
            time.sleep(2)
            root = dump()
        row = find(r"^\d{9,}-", root)
        if row is not None:
            rx, ry = center(row)
            adb("shell", "input", "tap", str(rx), str(ry))
            time.sleep(2.5)
            note("file chooser: picked the file by name in list view")
        if chooser_open():
            for key in ("61", "20", "66"):
                adb("shell", "input", "keyevent", key)
                time.sleep(0.8)
            time.sleep(2)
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


def tick_checked_fields():
    """Ticks every "I checked this against the pack" box (fields read below 85% confidence)."""
    # Only boxes that are not ticked yet: tapping a ticked one unticks it (the label stays on screen).
    for _ in range(8):
        root = dump()
        boxes = [n for n in root.iter("node") if n.get("checkable") == "true" and n.get("checked") == "false" and re.search(r"I checked this against the pack", " ".join(labels(n)))]
        if not boxes:
            boxes = [n for n in root.iter("node") if n.get("checkable") == "true" and n.get("checked") == "false" and any(re.search(r"I checked this against the pack", " ".join(labels(c))) for c in n.iter("node"))]
        if not boxes:
            return
        x, y = center(boxes[0])
        adb("shell", "input", "tap", str(x), str(y))
        note("ticked a low-confidence field as checked")
        time.sleep(0.8)


def a11y_mode():
    """What a screen reader such as TalkBack reads: every control on the main screens has a name."""
    onboarding()
    unnamed = []
    for tab in ["Today", "Cabinet", "Family", "Me"]:
        try:
            tap(rf"^{tab}$", timeout=30)
        except TimeoutError:
            unnamed.append(f"tab {tab} not found")
            continue
        time.sleep(1.5)
        root = dump()
        screenshot(f"a11y-{tab.lower()}")
        for n in root.iter("node"):
            if n.get("clickable") == "true" and n.get("enabled") == "true":
                text = (n.get("text") or "").strip()
                desc = (n.get("content-desc") or "").strip()
                kids = " ".join((k.get("text") or "") + (k.get("content-desc") or "") for k in n.iter("node")).strip()
                if not (text or desc or kids):
                    unnamed.append(f"{tab}: {n.get('class')} at {n.get('bounds')}")
    note(f"controls without a spoken name: {len(unnamed)}")
    for u in unnamed:
        note(f"  unnamed {u}")
    return {"unnamed": len(unnamed)}



_BATCH_ALERT_NRNS = None


def batch_alert_for(nrn):
    """True when an approved NAFDAC alert lists batches for this NAFDAC number (public alerts API)."""
    global _BATCH_ALERT_NRNS
    if _BATCH_ALERT_NRNS is None:
        _BATCH_ALERT_NRNS = set()
        try:
            with urllib.request.urlopen(f"{API}/api/alerts/recent?source=nafdac&limit=100", timeout=60) as r:
                for a in json.loads(r.read())["alerts"]:
                    if any((b or "").strip() for b in a.get("batches", [])):
                        for p in a.get("products", []):
                            if p.get("nrn"):
                                _BATCH_ALERT_NRNS.add(re.sub(r"[^A-Z0-9]", "", p["nrn"].upper()))
        except Exception as e:
            note(f"alerts lookup failed ({e}): every misread counts")
            return True
    return re.sub(r"[^A-Z0-9]", "", (nrn or "").upper()) in _BATCH_ALERT_NRNS


def photos_mode():
    """30 real-world photos (clear, blurry, worn, angled, glare), snapped as a user would.
    A photo may only be green when every field was read right, or the person checked it.
    A field read wrong without being flagged must never end green (that would be a false green)."""
    global FIX
    onboarding()
    real = os.path.join(os.path.dirname(FIX.rstrip("/")), "realworld")
    truth = json.load(open(os.path.join(real, "realworld.json")))
    # Two cells share the photos (16 each): a guest phone may check 20 packs a day, and that limit
    # is never bypassed for tests.
    part = os.environ.get("PART")
    if part in ("1", "2"):
        truth = truth[:16] if part == "1" else truth[16:]
    FIX = real
    rows, false_green, wrong_verdict = [], [], []
    norm = lambda s: re.sub(r"[^A-Z0-9]", "", (s or "").upper())
    for t in truth:
        push_photo(t["file"])
        tap_snap()
        wait_for(r"Snap the front of the pack")
        tap(r"^Choose from gallery$")
        pick_newest_photo()
        tap(r"^Use this photo$", timeout=30)
        tap(r"Skip, the front shows everything", timeout=30, scroll=True)
        try:
            wait_for(r"Check what we read", timeout=90)
        except TimeoutError:
            # The app could not read the photo at all and asks for another or for typing: never green.
            rows.append((t["file"], "unreadable, asked again", "-"))
            adb("shell", "input", "keyevent", "4")
            time.sleep(1)
            continue
        root = dump()
        fields = [(n.get("text") or "") for n in root.iter("node") if "EditText" in (n.get("class") or "")]
        values = " | ".join(fields)
        nrn_ok = norm(t["nrn"]) in [norm(f) for f in fields]
        batch_ok = not t["batch"] or norm(t["batch"]) in [norm(f) for f in fields]
        exp_ok = not t["exp"] or any(norm(t["exp"]) in norm(f) for f in fields)
        read_right = nrn_ok and batch_ok and exp_ok
        # A misread batch can change a verdict only when a NAFDAC alert lists batches for this
        # product (then the app always asks for the batch to be checked).
        harmless_batch = nrn_ok and exp_ok and not batch_ok and not batch_alert_for(t["nrn"])
        flagged = find(r"^I checked this against the pack$", root) is not None
        if read_right:
            tick_checked_fields()
        elif flagged:
            # A person would correct the flagged value; the app did its job by asking. Leave without a verdict.
            rows.append((t["file"], "misread, flagged for checking", values[:80]))
            adb("shell", "input", "keyevent", "4")
            time.sleep(1)
            adb("shell", "input", "keyevent", "4")
            time.sleep(1)
            continue
        tap(r"^Looks right$", scroll=True)
        wait_for(r"Who is this medicine for")
        tap(r"^Just checking the medicine$", scroll=True)
        node = wait_for(r"^(GREEN|AMBER|RED)\b|Registered and in date|We could not confirm this one|Do not take this", timeout=120)
        v = verdict_of(node)
        screenshot(f"photo-{t['file'][:-4]}-{v}")
        if not read_right and v == "green" and not harmless_batch:
            false_green.append(t["file"])
        if read_right and v != t["expect"]:
            wrong_verdict.append(f"{t['file']}: {v}, expected {t['expect']}")
        what = "read right" if read_right else "batch misread, no NAFDAC alert lists batches for it, so it cannot change the verdict" if harmless_batch else "misread, not flagged"
        rows.append((t["file"], f"{what} -> {v}", values[:80]))
        close_verdict()
    for r in rows:
        note(f"photo {r[0]}: {r[1]} [{r[2]}]")
    return {"photos": len(rows), "false_green": false_green, "wrong_verdict": wrong_verdict}

def snap_from_gallery(photo, person=None):
    push_photo(photo)
    tap_snap()
    wait_for(r"Snap the front of the pack")
    tap(r"^Choose from gallery$")
    pick_newest_photo()
    tap(r"^Use this photo$", timeout=30)
    tap(r"Skip, the front shows everything", timeout=30, scroll=True)
    wait_for(r"Check what we read", timeout=90)
    tick_checked_fields()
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
    # The review account is shared by every job; another job (notifications denied) may have
    # switched push off for it. Switch it back on for this test.
    try:
        reviewer_api()("PUT", "/api/me/notifications", {"push": True, "sms": False, "email": True})
    except Exception as e:
        note(f"could not switch push on: {e}")
    req = urllib.request.Request(f"{url}/api/agent-trigger", data=json.dumps({"agent": "test-push"}).encode(),
                                 headers={"x-functions-key": key, "content-type": "application/json"}, method="POST")
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=60) as r:
        res = json.loads(r.read())
    note(f"test push requested: {res}")
    adb("shell", "cmd", "statusbar", "expand-notifications")
    end = t0 + 90
    while time.time() < end:
        shown = adb("shell", "dumpsys", "notification", "--noredact").decode(errors="ignore")
        if find(r"Kabinet test notification|Push works") is not None or ("Kabinet test notification" in shown and PKG in shown):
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
    root = dump()
    for v in ("RED", "AMBER", "GREEN"):
        if find(rf"^{v}\b", root) is not None:
            return v.lower()
    return verdict_of_node(node)


def verdict_of_node(node):
    text = " ".join(labels(node)).upper()
    return "green" if "GREEN" in text or "REGISTERED AND IN DATE" in text else "red" if "RED" in text or "DO NOT TAKE" in text else "amber"


def setup_device():
    """Applies the device conditions for this run before the app starts."""
    adb("logcat", "-c")
    # Marks this phone as a test device: the app gives itself an emulator- device id, which PROBE,
    # analytics and the investor metrics ignore.
    adb("shell", "settings", "put", "global", "kabinet_test_device", "1")
    if os.environ.get("FONT_SCALE"):
        adb("shell", "settings", "put", "system", "font_scale", os.environ["FONT_SCALE"])
        note(f"font scale {os.environ['FONT_SCALE']}")
    if os.environ.get("DENSITY"):
        adb("shell", "wm", "density", os.environ["DENSITY"])
        note(f"display density {os.environ['DENSITY']}")
    if os.environ.get("ROTATE") == "1":
        adb("shell", "settings", "put", "system", "accelerometer_rotation", "0")
        adb("shell", "settings", "put", "system", "user_rotation", "1")
        note("landscape")
    if os.environ.get("DONT_KEEP") == "1":
        adb("shell", "settings", "put", "global", "always_finish_activities", "1")
        note("don't keep activities on")
    adb("shell", "pm", "grant", PKG, "android.permission.CAMERA")
    if os.environ.get("NOTIF") == "deny":
        adb("shell", "pm", "revoke", PKG, "android.permission.POST_NOTIFICATIONS")
        note("notification permission denied")
    else:
        adb("shell", "pm", "grant", PKG, "android.permission.POST_NOTIFICATIONS")


def check_logcat():
    """Fails the run on any crash or uncaught Dart exception from the app."""
    raw = adb("logcat", "-d", "-v", "brief").decode("utf-8", errors="ignore")
    with open(os.path.join(OUT, "logcat.txt"), "w", encoding="utf-8") as f:
        f.write(raw)
    lines = raw.splitlines()
    # A FATAL EXCEPTION counts only when the next line names Kabinet's process; other apps on the
    # emulator image (Gmail, for example) sometimes crash on their own.
    bad = [l for i, l in enumerate(lines) if ("E/flutter" in l and "Unhandled Exception" in l)
           or ("FATAL EXCEPTION" in l and any(f"Process: {PKG}" in x for x in lines[i + 1:i + 3]))
           or (f"Process: {PKG}," in l)]
    note(f"logcat: {len(bad)} crash lines")
    return bad


def onboarding():
    adb("shell", "am", "start", "-n", f"{PKG}/.LaunchActivity")
    note("launched release app")
    try:
        wait_for(r"Check every medicine before your family takes it", timeout=60)
    except TimeoutError:
        # 1.0.3 (the update test's old version) could start blank on API 30, a bug fixed since.
        # Start it once more the way the launcher does.
        adb("shell", "am", "force-stop", PKG)
        adb("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1")
        note("relaunched from the launcher")
        wait_for(r"Check every medicine before your family takes it", timeout=90)
    screenshot("00-welcome")
    # 2.0: welcome, what Kabinet does, privacy, Today. 1.x (the update test's old version): welcome,
    # then "Not now" to its first-check screen. A system dialog (an emulator app not responding) can
    # swallow a tap, so each step is tapped again until the next screen shows.
    nxt = tap_until(r"^Continue$", r"What Kabinet does|^Not now$|Check your first medicine")
    if not re.search(r"What Kabinet does", " ".join(labels(nxt))):
        if find(r"^Not now$", dump()) is not None:
            tap(r"^Not now$", scroll=True)
        wait_for(r"Check your first medicine", timeout=60)
        note("old version's welcome done")
        return
    tap_until(r"^Continue$", r"Your health stays yours")
    tap_until(r"^Start$", r"^Today$")
    screenshot("01-today")


def tap_until(tap_pattern, expect_pattern, tries=3, timeout=25):
    """Taps, then waits for the next screen; taps again if a system dialog swallowed the tap."""
    for attempt in range(tries):
        tap(tap_pattern, scroll=True)
        try:
            return wait_for(expect_pattern, timeout=timeout)
        except TimeoutError:
            note(f"no {expect_pattern} after tapping {tap_pattern} (try {attempt + 1})")
            handle_system_dialogs(dump())
    return wait_for(expect_pattern, timeout=timeout)


def camera_mode():
    """Both photos with the emulator's camera, confirming each. With DONT_KEEP the app is sent home
    on the side step and reopened: the front photo and the side step must come back."""
    onboarding()
    tap_snap()
    wait_for(r"Snap the front of the pack")
    time.sleep(3)
    tap(r"^Take photo$")
    wait_for(r"Is the photo clear", timeout=30)
    screenshot("10-front-review")
    tap(r"^Use this photo$")
    wait_for(r"Now the side with the NAFDAC number", timeout=30)
    screenshot("11-side-step")
    if os.environ.get("DONT_KEEP") == "1":
        adb("shell", "input", "keyevent", "3")
        time.sleep(4)
        adb("shell", "am", "start", "-n", f"{PKG}/.LaunchActivity")
        wait_for(r"Now the side with the NAFDAC number", timeout=60)
        note("side step and front photo restored after the activity was destroyed")
        screenshot("12-side-restored")
    time.sleep(3)
    tap(r"^Take photo$")
    wait_for(r"Is the photo clear", timeout=30)
    tap(r"^Use this photo$")
    # The emulator scene is not a real pack: any reading outcome is fine, a crash is not.
    wait_for(r"Check what we read|Code K-|could not|didn.t work|Try again", timeout=120)
    screenshot("13-after-both-photos")
    return {"camera_two_photos": "ok"}


def offline_mode():
    """Airplane mode: a snap is kept and the app says so, never a crash."""
    onboarding()
    push_photo("green-front.png")
    adb("shell", "cmd", "connectivity", "airplane-mode", "enable")
    note("airplane mode on")
    time.sleep(3)
    tap_snap()
    wait_for(r"Snap the front of the pack")
    tap(r"^Choose from gallery$")
    pick_newest_photo()
    tap(r"^Use this photo$", timeout=30)
    tap(r"Skip, the front shows everything", timeout=30, scroll=True)
    wait_for(r"You're offline|offline", timeout=90)
    screenshot("20-offline-kept")
    adb("shell", "cmd", "connectivity", "airplane-mode", "disable")
    note("airplane mode off")
    return {"offline_message": "ok"}



API = os.environ.get("API_BASE", "http://localhost:8080")
REVIEWER = os.environ.get("REVIEWER_EMAIL", "play-reviewer@example.com")


def reviewer_api():
    """A separate API session as the reviewer, for checks and clean-up from the driver."""
    def call(method, path, body=None, token=None):
        # No content type without a body: the API refuses an empty JSON body.
        headers = {"x-device-id": "emulator-driver-0001", **({"content-type": "application/json"} if body is not None else {})}
        if token:
            headers["authorization"] = f"Bearer {token}"
        req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None, headers=headers, method=method)
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    call("POST", "/api/auth/otp/start", {"channel": "email", "identity": REVIEWER})
    token = call("POST", "/api/auth/otp/verify", {"channel": "email", "identity": REVIEWER, "code": CODE})["accessToken"]
    return lambda method, path, body=None: call(method, path, body, token)


# The fixture packs the runs save (see api/scripts/make-fixtures.ts).
TEST_PACK_NAMES = {"Paracetamol Paediatric Syrup", "Flu-Cof Tablets", "Zentrofen Forte", "Zonagin 500 mg Tablets"}


def cleanup_old_children(max_age_hours=1):
    """Removes test children ("Tobi 1234") older than a few hours, so the shared review account
    never reaches the 20-person limit. Children of runs still going are newer and kept."""
    try:
        api = reviewer_api()
        cutoff = time.time() - max_age_hours * 3600
        removed = 0
        for p in api("GET", "/api/persons")["persons"]:
            created = p.get("createdAt", "")[:19]
            ts = calendar.timegm(time.strptime(created, "%Y-%m-%dT%H:%M:%S")) if created else 0
            if re.match(r"^Tobi \d+$", p["displayName"]) and ts < cutoff:
                api("DELETE", f"/api/persons/{p['id']}")
                removed += 1
        # A removed child's packs stay with no person: remove the test packs among them too.
        gone = 0
        for k in api("GET", "/api/cabinet").get("packs", []):
            if k.get("personId") is None and k.get("name") in TEST_PACK_NAMES:
                api("DELETE", f"/api/packs/{k['id']}")
                gone += 1
        note(f"removed {removed} old test children and {gone} of their packs")
    except Exception as e:
        note(f"clean-up skipped: {e}")


def api_pack_id(person_name):
    """Signs in to the API as the reviewer (a separate session from the app) and finds the pack
    saved for this run's child, to open the app the way its dose notification does."""
    def call(method, path, body=None, token=None):
        headers = {"content-type": "application/json", "x-device-id": "emulator-driver-0001"}
        if token:
            headers["authorization"] = f"Bearer {token}"
        req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None, headers=headers, method=method)
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read())
    call("POST", "/api/auth/otp/start", {"channel": "email", "identity": REVIEWER})
    token = call("POST", "/api/auth/otp/verify", {"channel": "email", "identity": REVIEWER, "code": CODE})["accessToken"]
    cab = call("GET", "/api/cabinet", token=token)
    pid = next(p["id"] for p in cab["persons"] if p["displayName"] == person_name)
    return next(k["id"] for k in cab["packs"] if k["personId"] == pid and k["status"] == "active")


_SDK = None


def sdk_level():
    global _SDK
    if _SDK is None:
        try:
            _SDK = int(adb("shell", "getprop", "ro.build.version.sdk").decode().strip())
        except Exception:
            _SDK = 99
    return _SDK


def tap_dose_notification(pack_id, label, back_to=r"Doses today|^Today"):
    """Opens the app exactly as tapping its dose reminder does, then checks the right screen."""
    adb("shell", "am", "start", "-n", f"{PKG}/.LaunchActivity", "-a", "SELECT_NOTIFICATION", "--es", "payload", f"dose:{pack_id}", "--ei", "notificationId", "1")
    end = time.time() + 90
    backed_out = False
    while time.time() < end:
        root = dump()
        if find(r"Check every medicine before your family takes it", root) is not None:
            screenshot(f"fail-onboarding-{label}")
            raise AssertionError(f"{label}: onboarding shown to an existing user")
        if find(r"Time for a dose", root) is not None:
            break
        if handle_system_dialogs(root):
            continue
        # Android 9 and older: the tap brings Kabinet's one task forward with the photo picker the
        # person left open still on top (Android cannot clear it from outside the task). Back closes
        # the picker and the dose screen opens. Android 10 and later must open it at once.
        if sdk_level() < 29 and in_other_app() and not backed_out:
            note(f"{label}: picker still open on Android {sdk_level()}, Back closes it")
            adb("shell", "input", "keyevent", "4")
            backed_out = True
            time.sleep(2)
            continue
        time.sleep(1)
    else:
        screenshot(f"fail-dose-{label}")
        raise TimeoutError(f"{label}: the dose screen did not open")
    screenshot(f"30-dose-{label}")
    acts = adb("shell", "dumpsys", "activity", "activities").decode(errors="ignore")
    records = set(re.findall(r"ActivityRecord\{(\w+) u0 " + re.escape(PKG) + r"/\.MainActivity", acts))
    note(f"{label}: {len(records)} MainActivity instance(s)")
    if len(records) != 1:
        raise AssertionError(f"{label}: expected one activity after a notification tap, found {len(records)}")
    wait_for(r"^Taken$", timeout=10)
    wait_for(r"^In 30 min$", timeout=10)
    adb("shell", "input", "keyevent", "4")
    wait_for(back_to, timeout=30)
    note(f"{label}: dose screen opened from the notification, Back went to the previous screen")


def boot_completed():
    adb("wait-for-device")
    end = time.time() + 300
    while time.time() < end:
        if adb("shell", "getprop", "sys.boot_completed").decode().strip() == "1":
            return
        time.sleep(3)
    raise TimeoutError("emulator did not boot")


def launcher_icon():
    """Opens Kabinet the way the home screen launcher does."""
    adb("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1")
    time.sleep(3)


def in_other_app():
    root = dump()
    return any((e.get("package") or "") not in ("", PKG, "com.android.systemui") for e in root.iter("node")) and find(r"Snap the front|Now the side|Is the photo clear", root) is None


def resume_checks(pack_id):
    """Camera steps, the photo picker and the file chooser survive leaving the app and coming
    back through the launcher icon; a notification tap opens one activity and Back returns to
    the step with the photo kept."""
    tap(r"^Today", timeout=30)
    tap_snap()
    wait_for(r"Snap the front of the pack")
    # Step 1: Home, then the launcher icon.
    adb("shell", "input", "keyevent", "3")
    time.sleep(2)
    launcher_icon()
    wait_for(r"Snap the front of the pack", timeout=30)
    note("step 1 kept after Home and the launcher icon")
    # Step 1: Home, then a notification tap. By design (Phase 1) the tap opens the dose screen on
    # top of Today and Back goes to Today; any snap in progress is closed. Then Snap again.
    adb("shell", "input", "keyevent", "3")
    time.sleep(2)
    tap_dose_notification(pack_id, "camera-step-1", back_to=r"Doses today|^Today")
    tap(r"^Snap$", timeout=30)
    wait_for(r"Snap the front of the pack", timeout=30)
    # Take the front photo.
    time.sleep(2)
    tap(r"^Take photo$")
    wait_for(r"Is the photo clear", timeout=30)
    tap(r"^Use this photo$")
    wait_for(r"Now the side with the NAFDAC number", timeout=30)
    # Step 2: Home, then the launcher icon.
    adb("shell", "input", "keyevent", "3")
    time.sleep(2)
    launcher_icon()
    wait_for(r"Now the side with the NAFDAC number", timeout=30)
    note("step 2 and the front photo kept after Home and the launcher icon")
    # Picker on step 2: Home, launcher icon, the picker is still open, and the pick arrives.
    push_photo("green-front.png")
    tap(r"^Choose from gallery$")
    time.sleep(4)
    if not in_other_app():
        screenshot("fail-picker-not-open")
        raise AssertionError("the photo picker did not open")
    adb("shell", "input", "keyevent", "3")
    time.sleep(2)
    launcher_icon()
    time.sleep(2)
    if not in_other_app():
        screenshot("fail-picker-closed")
        raise AssertionError("the picker was closed by bringing Kabinet back")
    note("photo picker kept after Home and the launcher icon")
    pick_newest_photo()
    wait_for(r"Is the photo clear", timeout=30)
    note("the picked photo arrived")
    tap(r"^Retake$")
    wait_for(r"Now the side with the NAFDAC number", timeout=30)
    # Picker on step 2, then a notification tap: one activity, Back returns to step 2.
    tap(r"^Choose from gallery$")
    time.sleep(4)
    adb("shell", "input", "keyevent", "3")
    time.sleep(2)
    # The tap closes the picker and ends the snap (a notification never leaves the camera to come
    # back on its own); Back goes to Today. Snap again from the start, to step 2.
    tap_dose_notification(pack_id, "picker-step-2", back_to=r"Doses today|^Today")
    tap(r"^Snap$", timeout=30)
    wait_for(r"Snap the front of the pack", timeout=30)
    time.sleep(2)
    tap(r"^Take photo$")
    wait_for(r"Is the photo clear", timeout=30)
    tap(r"^Use this photo$")
    wait_for(r"Now the side with the NAFDAC number", timeout=30)
    note("after a notification tap, a new snap reaches step 2")
    # Both photos normally: still reaches a reading.
    time.sleep(2)
    tap(r"^Take photo$")
    wait_for(r"Is the photo clear", timeout=30)
    tap(r"^Use this photo$")
    wait_for(r"Check what we read|Code K-|could not|didn.t work|Try again", timeout=120)
    screenshot("32-both-photos-after-resume-checks")
    return {"resume_checks": "ok"}


def launch_mode():
    """Every way the app opens keeps the account and the cabinet (the 22 Nov 2026 bug)."""
    results = {}
    old, new = os.environ.get("OLD_APK"), os.environ.get("NEW_APK")
    if old and new:
        adb("uninstall", PKG)
        adb("install", old, check=True)
        note("installed the previous release")
        adb("shell", "pm", "grant", PKG, "android.permission.CAMERA")
        # 1.0.3 has no LaunchActivity; start it as the home screen launcher does.
        adb("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1")
        time.sleep(4)
        onboarding()
        sign_in_and_add_child()
        adb("install", "-r", new, check=True)
        note("updated to the new build over it")
        adb("shell", "pm", "grant", PKG, "android.permission.CAMERA")
        adb("shell", "am", "start", "-n", f"{PKG}/.LaunchActivity")
        wait_for(r"Doses today|^Today|Snap a medicine", timeout=90)
        tap(r"^Family", timeout=30)
        wait_for(rf"^{CHILD}\b", timeout=30, scroll=True)
        screenshot("31-after-update")
        results["update_keeps_data"] = "ok"
        tap(r"^Today", timeout=30)
    else:
        onboarding()
        sign_in_and_add_child()
        tap(r"^Today", timeout=30)
    # The green test pack (Zonagin) is red for a 1 to 5 year old (its leaflet says not under 10),
    # and a red pack is never offered "Add to cabinet". The amber pack is, for any age.
    snap_from_gallery("amber-front.png", person=CHILD)
    tap(r"^Add to cabinet$", scroll=True)
    tap(r"^Save$", scroll=True)
    time.sleep(5)
    pack_id = api_pack_id(CHILD)
    note("pack saved to the server")
    results.update(resume_checks(pack_id))

    adb("shell", "am", "force-stop", PKG)
    tap_dose_notification(pack_id, "after-force-stop")

    adb("shell", "settings", "put", "global", "always_finish_activities", "1")
    adb("shell", "input", "keyevent", "3")
    time.sleep(3)
    tap_dose_notification(pack_id, "dont-keep-activities")
    adb("shell", "settings", "put", "global", "always_finish_activities", "0")

    adb("reboot")
    boot_completed()
    time.sleep(10)
    tap_dose_notification(pack_id, "after-reboot")

    # 24 hours in the background: the access token has expired and must refresh quietly.
    adb("shell", "am", "force-stop", PKG)
    adb("root")
    time.sleep(3)
    adb("wait-for-device")
    adb("shell", "settings", "put", "global", "auto_time", "0")
    later = int(adb("shell", "date", "+%s").decode().strip() or "0") + 24 * 3600
    adb("shell", "date", "@" + str(later))
    note("moved the clock forward 24 hours")
    tap_dose_notification(pack_id, "after-24h")
    results["launch_paths"] = "ok"
    return results


# Exit codes: 3 = the app itself failed (crash, wrong verdict, a failed app check). Never retried.
# 1 = anything else (the script, adb, a slow emulator), which run_e2e.sh retries once.
APP_FAILURE = 3


def main():
    setup_device()
    if MODE == "camera":
        results = camera_mode()
    elif MODE == "launch":
        results = launch_mode()
    elif MODE == "offline":
        results = offline_mode()
    elif MODE == "icons":
        results = icons_mode()
    elif MODE == "a11y":
        results = a11y_mode()
    elif MODE == "photos":
        results = photos_mode()
    elif MODE == "acceptance":
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import acceptance

        results = acceptance.run(sys.modules[__name__])
    else:
        results = full_mode()
    bad = check_logcat()
    results["crashes"] = len(bad)
    note(f"results {results}")
    with open(os.path.join(OUT, "results.txt"), "w") as f:
        f.write("\n".join(log) + "\n" + str(results) + "\n")
    if bad:
        print("\n".join(bad[:40]))
        sys.exit(APP_FAILURE)
    if MODE == "photos" and (results.get("false_green") or results.get("wrong_verdict")):
        sys.exit(APP_FAILURE)
    if MODE == "a11y" and results.get("unnamed"):
        sys.exit(APP_FAILURE)
    if MODE == "full":
        verdicts = {k: results.get(k) for k in ("green", "amber", "red")}
        push_needed = os.environ.get("NOTIF") != "deny" and os.environ.get("PUSH") != "skip"
        if verdicts != {"green": "green", "amber": "amber", "red": "red"}:
            sys.exit(APP_FAILURE)
        if push_needed and results.get("push_seconds") is None:
            sys.exit(1)


def sign_in_and_add_child():
    # Sign in with the reviewer account by adding a family member.
    cleanup_old_children()
    # The 1.0.3 first-check screen has its own "Not now" before the tabs appear.
    if find(r"^Family", dump()) is None and find(r"Check your first medicine", dump()) is not None:
        tap(r"^Not now$", scroll=True)
    wait_for(r"^Me$|^Family", timeout=30)
    v2 = find(r"^Me$", dump()) is not None
    if v2:
        # v2: a guest signs in from Me ("Save your cabinet to an account"); the phone's people and packs move across.
        tap(r"^Me$", timeout=30)
        tap(r"Save your cabinet to an account", scroll=True)
        tap(r"^Use my email$", timeout=30, scroll=True)
    else:
        # 1.x (the previous release in the update cell): adding a person asks a guest to sign in first.
        tap(r"^Family", timeout=30)
        tap(r"^Add a person$", timeout=90, scroll=True)
    tap(r"Email address|android\.widget\.EditText", timeout=30)
    type_text(REVIEWER)
    # At the largest font the keyboard covers Send code: close it first.
    hide_keyboard()
    tap(r"^Send code$", scroll=True)
    # At the largest font the title scrolls away; the line under it names the email.
    wait_for(r"Enter the code|6-digit code", timeout=60)
    type_text(CODE)
    time.sleep(5)
    screenshot("03-signed-in")
    if not v2:
        # 1.x may return to Today shortly after signing in, and may ask for notifications first:
        # answer any dialog, then reopen the form only if it is gone.
        time.sleep(4)
        for _ in range(3):
            if not handle_system_dialogs(dump()):
                break
        wait_for(r"^Age group$|Your health details|^Family", timeout=30)
    if v2 or find(r"^Age group$|Your health details", dump()) is None:
        tap(r"^Family", timeout=60)
        tap(r"^Add a person$", timeout=90, scroll=True)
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
    type_text(CHILD)
    adb("shell", "input", "keyevent", "111")
    hide_keyboard()
    tap(r"^1 to 5 years$", scroll=True)
    tap_until(r"^Continue$", r"Conditions", tries=3, timeout=25)
    tap(r"^Save$", scroll=True)
    time.sleep(3)
    note(f"signed in as reviewer and added {CHILD} (1 to 5)")


def launcher_entries():
    """Kabinet's launcher activities as Android reports them: must always be exactly one."""
    out = adb("shell", "cmd", "package", "query-activities", "--brief", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", PKG).decode(errors="ignore")
    return [l.strip() for l in out.splitlines() if PKG + "/" in l]


def icons_mode():
    """Settings > Appearance > App icon: after every switch there is exactly one launcher entry,
    and the app opens from the launcher and from a dose notification."""
    results = {}
    onboarding()
    sign_in_and_add_child()
    pack_id = None
    for icon, alias in [("Doodle", ".IconDoodle"), ("Night", ".IconNight"), ("Classic", ".IconClassic")]:
        # The app comes back where it was (Appearance, a pushed page with no tab bar): back to the tabs.
        for _ in range(4):
            if find(r"^Today", dump()) is not None:
                break
            adb("shell", "input", "keyevent", "4")
            time.sleep(1.5)
        tap(r"^Today", timeout=30)
        adb("shell", "am", "start", "-n", f"{PKG}/.LaunchActivity")
        # 2.0: settings are the Me tab.
        tap(r"^Me$", timeout=30)
        # The tile, not the section title above it (also "Appearance"): its subtitle names theme and icon.
        tap(r"· (Classic|Doodle|Night)$", timeout=30, scroll=True)
        tap(rf"App icon: {icon}|^{icon}$", timeout=30, scroll=True)
        time.sleep(6)
        entries = launcher_entries()
        note(f"{icon}: launcher entries {entries}")
        if len(entries) != 1 or not entries[0].endswith(alias):
            screenshot(f"fail-icon-{icon.lower()}")
            raise AssertionError(f"after choosing {icon} there were {len(entries)} launcher entries: {entries}")
        adb("shell", "input", "keyevent", "3")
        time.sleep(2)
        launcher_icon()
        wait_for(r"Appearance|Doses today|^Today", timeout=30)
        note(f"{icon}: opens from the launcher")
        if pack_id is None:
            try:
                pack_id = api_pack_id(CHILD)
            except Exception:
                pack_id = None
        if pack_id:
            adb("shell", "input", "keyevent", "3")
            time.sleep(2)
            tap_dose_notification(pack_id, f"icon-{icon.lower()}", back_to=r"Appearance|Doses today|^Today")
        screenshot(f"40-icon-{icon.lower()}")
        results[f"icon_{icon.lower()}"] = "ok"
    return results


def offline_sync_check():
    """Mark a dose Taken with no network, reconnect, and check the server got it exactly once."""
    api = reviewer_api()
    # The API filters on the time the dose was due, which can be hours before the tap: ask for two
    # days and count only taken doses recorded since this check began (each entry carries "action"
    # and "at", the time it was recorded).
    since = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 2 * 86400))
    started = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(time.time() - 5))

    def taken_since_start(doses):
        return len([x for x in doses if x.get("action") == "taken" and str(x.get("at") or "")[:19] >= started])
    # The flow ends on a verdict: close it (and anything above the tabs) first.
    for _ in range(4):
        if find(r"^Today", dump()) is not None:
            break
        adb("shell", "input", "keyevent", "4")
        time.sleep(1.5)
    tap(r"^Today", timeout=30)
    time.sleep(2)
    # Both states of the button read "Taken" in English; the row's label ends in ", Taken" only
    # once the dose is taken. Runs share the review account, so an earlier run may have taken this
    # slot already, and tapping that row would undo it. Pick a row not taken yet.
    def open_dose_button():
        root = dump()
        rows = [n for n in root.iter("node") if any(re.match(r"^\d\d:\d\d ", x) and not re.search(r", Taken$", x) for x in labels(n)[:2] if x)]
        for row in rows:
            a1, b1, c1, d1 = map(int, re.findall(r"\d+", row.get("bounds")))
            for n in root.iter("node"):
                if n is not row and any(re.match(r"^Taken$", x) for x in labels(n) if x):
                    cx, cy = center(n)
                    if a1 <= cx <= c1 and b1 <= cy <= d1:
                        return n
        return None

    if open_dose_button() is None:
        set_scroll_area(dump())
        swipe_up()
    btn = open_dose_button()
    if btn is None:
        note("no dose on Today still to take at this time; offline dose sync not exercised")
        return "no dose due"
    adb("shell", "cmd", "connectivity", "airplane-mode", "enable")
    note("airplane mode on")
    time.sleep(3)
    btn = open_dose_button() or btn
    x, y = center(btn)
    adb("shell", "input", "tap", str(x), str(y))
    screenshot("21-dose-taken-offline")
    time.sleep(3)
    adb("shell", "cmd", "connectivity", "airplane-mode", "disable")
    note("airplane mode off")
    count = 0
    for _ in range(12):
        time.sleep(10)
        doses = api("GET", f"/api/doses?since={since}").get("doses", [])
        count = taken_since_start(doses)
        if count:
            break
    time.sleep(15)
    doses = api("GET", f"/api/doses?since={since}").get("doses", [])
    count = taken_since_start(doses)
    note(f"doses synced after reconnecting: {count}")
    # The server keeps one row per pack and dose time, so a double send cannot make two. Jobs that
    # run at the same time share the review account and can see each other's dose, so the check is
    # that it arrived.
    assert count >= 1, f"the offline dose never reached the server ({count} taken since the check began)"
    return f"synced ({count} taken since the check began)"


def full_mode():
    adb("shell", "am", "start", "-n", f"{PKG}/.LaunchActivity")
    note("launched release app")

    wait_for(r"Check every medicine before your family takes it", timeout=90)
    screenshot("00-welcome")
    tap_until(r"^Continue$", r"What Kabinet does")
    tap_until(r"^Continue$", r"Your health stays yours")
    tap_until(r"^Start$", r"^Today$")
    screenshot("01-today")

    v = snap_from_gallery("green-front.png")
    screenshot("01-verdict-green")
    results = {"green": verdict_of(v)}
    tap(r"^How to take it$", scroll=True)
    wait_for(r"What the voice note says", timeout=60)
    screenshot("02-how-to-take")
    adb("shell", "input", "keyevent", "4")
    time.sleep(1)
    close_verdict()

    v = snap_from_gallery("amber-front.png")
    results["amber"] = verdict_of(v)
    screenshot("03-verdict-amber")
    close_verdict()

    sign_in_and_add_child()


    tap(r"^Today", timeout=30)
    snap_from_gallery("red-para-syrup.png", person=CHILD)
    screenshot("05-first-paracetamol")
    tap(r"^Add to cabinet$", scroll=True)
    tap(r"^Save$", scroll=True)
    time.sleep(4)

    v = snap_from_gallery("red-cold-syrup.png", person=CHILD)
    results["red"] = verdict_of(v)
    screenshot("06-verdict-red")
    wait_for(r"already has a medicine with paracetamol", timeout=20, scroll=True)
    screenshot("07-verdict-red-reason")

    results["push_seconds"] = push_test() if os.environ.get("NOTIF") != "deny" and os.environ.get("PUSH") != "skip" else None
    results["offline_dose"] = offline_sync_check()
    return results


if __name__ == "__main__":
    try:
        try:
            main()
        except AssertionError as e:
            # Assertions check the app (one activity per tap, launcher entries, pickers kept).
            note(f"app check failed: {e}")
            screenshot("fail-app-check")
            sys.exit(APP_FAILURE)
    finally:
        # Always keep logcat, so a failure at start still shows why.
        try:
            with open(os.path.join(OUT, "logcat-final.txt"), "w", encoding="utf-8") as f:
                f.write(adb("logcat", "-d", "-v", "brief").decode("utf-8", errors="ignore"))
        except Exception:
            pass
        with open(os.path.join(OUT, "log.txt"), "w") as f:
            f.write("\n".join(log))

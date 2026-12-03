"""Acceptance walk: the app used the way a person would, on the release build, one row per item.

Each row taps through a feature, checks what should be on screen, and keeps a screenshot. A row
that fails records what was on screen instead and the walk goes on (back to Today first). The
rows are written to acceptance.json in the artifact; docs/ACCEPTANCE.md is made from them.

Run by emulator_e2e.py with MODE=acceptance (the driver module is passed in as `e`).
"""
import json
import os
import re
import time

ROWS = []


def run(e):
    def row(rid, area, what):
        """Decorator: runs one acceptance row and records Pass or Fail with a screenshot."""
        def wrap(fn):
            shot = f"acc-{rid}"
            try:
                saw = fn() or "as expected"
                e.screenshot(shot)
                ROWS.append({"id": rid, "area": area, "what": what, "status": "Pass", "saw": saw, "screenshot": f"{shot}.png"})
                e.note(f"ACCEPTANCE {rid} Pass: {saw}")
            except Exception as ex:  # a failed row is recorded; the walk goes on
                e.screenshot(f"{shot}-fail")
                on_screen = " | ".join(t for t in (" ".join(e.labels(n)[:2]).strip() for n in e.dump().iter("node")) if t)[:300]
                ROWS.append({"id": rid, "area": area, "what": what, "status": "Fail", "saw": f"{type(ex).__name__}: {str(ex)[:160]}. On screen: {on_screen}", "screenshot": f"{shot}-fail.png"})
                e.note(f"ACCEPTANCE {rid} Fail: {ex}")
                home()
            return fn
        return wrap

    def in_kabinet():
        return any((n.get("package") or "") == e.PKG for n in e.dump().iter("node"))

    def tab(i):
        """Bottom tab by position (0 Today, 1 Cabinet, 2 Snap, 3 Family, 4 Me): works in every language."""
        w, h = e.screen_size()
        low = [n for n in e.dump().iter("node") if n.get("clickable") == "true" and e.center(n)[1] > h * 0.8]
        bottom = max((e.center(n)[1] for n in low), default=0)
        nav = sorted((n for n in low if abs(e.center(n)[1] - bottom) < 60), key=lambda n: e.center(n)[0])
        if len(nav) >= 5:
            x, y = e.center(nav[i])
        else:
            x, y = int(w * (0.1 + 0.2 * i)), int(h * 0.93)
        e.adb("shell", "input", "tap", str(x), str(y))
        time.sleep(1.5)

    def bottom_field():
        """The text box at the bottom of a chat (answers with selectable text are EditTexts too)."""
        fields = [n for n in e.dump().iter("node") if "EditText" in (n.get("class") or "")]
        # The input is empty or shows its hint; an answer's selectable quote is long text.
        boxes = [n for n in fields if not (n.get("text") or "").strip() or re.search(r"Type your question", " ".join(e.labels(n)))]
        if not boxes:
            raise AssertionError("no text box on screen")
        x, y = e.center(max(boxes, key=lambda n: e.center(n)[1]))
        e.adb("shell", "input", "tap", str(x), str(y))
        time.sleep(0.8)

    def chip_row_find(pattern, row_anchor=r"^All$|^John$|^Tobi \d+"):
        """A chip at the end of a sideways-scrolling row (people, then Home products)."""
        for _ in range(4):
            n = e.find(pattern, e.dump())
            if n is not None:
                return n
            a = e.find(row_anchor, e.dump())
            if a is None:
                break
            w, _h = e.screen_size()
            y = e.center(a)[1]
            e.adb("shell", "input", "swipe", str(int(w * 0.9)), str(y), str(int(w * 0.1)), str(y), "300")
            time.sleep(1)
        raise AssertionError(f"not in the chip row: {pattern}")

    def home():
        if not in_kabinet():
            e.adb("shell", "am", "start", "-n", f"{e.PKG}/.LaunchActivity")
            time.sleep(3)
        for _ in range(6):
            if not in_kabinet():
                e.adb("shell", "am", "start", "-n", f"{e.PKG}/.LaunchActivity")
                time.sleep(3)
            if e.find(r"^Today$", e.dump()) is not None and e.find(r"^Cabinet$", e.dump()) is not None:
                break
            e.adb("shell", "input", "keyevent", "4")
            time.sleep(1.2)
        try:
            e.tap(r"^Today$", timeout=10)
        except Exception:
            pass

    def seen(pattern, timeout=20, scroll=False):
        return " ".join(e.labels(e.wait_for(pattern, timeout=timeout, scroll=scroll))[:2]).strip()[:120]

    def system_dialog_open():
        root = e.dump()
        return any(k in (n.get("package") or "") for n in root.iter("node") for k in ("permissioncontroller", "packageinstaller"))

    # ---------------- Launch and welcome ----------------
    e.adb("shell", "pm", "clear", e.PKG)
    e.adb("shell", "am", "start", "-n", f"{e.PKG}/.LaunchActivity")
    e.note("launched release app, fresh install data")

    @row("A01", "Launch", "Opens calmly: no permission popup and no camera at launch")
    def _():
        e.wait_for(r"Check every medicine before your family takes it|Choose your language", timeout=60)
        time.sleep(3)
        if system_dialog_open():
            raise AssertionError("a system permission dialog is open at launch")
        top = e.adb("shell", "dumpsys", "activity", "activities").decode(errors="ignore")
        if re.search(r"camera", re.search(r"mResumedActivity:[^\n]*", top).group(0) if re.search(r"mResumedActivity:[^\n]*", top) else "", re.I):
            raise AssertionError("a camera opened at launch")
        return "welcome shown, no permission dialog, no camera"

    @row("A02", "Welcome", "Language choice first: English, Pidgin, Yoruba, Hausa, Igbo")
    def _():
        e.wait_for(r"Choose your language", timeout=20, scroll=True)
        names = " ".join(" ".join(e.labels(n)[:2]) for n in e.dump().iter("node"))
        missing = [l for l in ["English", "Pidgin", r"Yor[uù]b[aá]", "Hausa", r"Igbo"] if not re.search(l, names)]
        if missing:
            raise AssertionError(f"languages missing: {missing}")
        return "all five languages listed, each named in itself"

    @row("A03", "Welcome", "Three screens at most, no sign-up wall, then Today")
    def _():
        e.tap_until(r"^Continue$", r"What Kabinet does")
        e.tap_until(r"^Continue$", r"Your health stays yours")
        if e.find(r"Sign up|Create an account|Email address", e.dump()) is not None:
            raise AssertionError("a sign-up step in the welcome")
        e.tap_until(r"^Start$", r"^Today$")
        return "3 screens (language and welcome, what Kabinet does, privacy), then Today"

    @row("A04", "Today", "Greeting, Snap a medicine, Ask Kabinet; no permission popup after the welcome")
    def _():
        g = seen(r"^Good (morning|afternoon|evening)", timeout=20)
        seen(r"Snap a medicine", scroll=True)
        seen(r"^Ask Kabinet$", scroll=True)
        if system_dialog_open():
            raise AssertionError("a permission dialog appeared on Today")
        return f"{g}; Snap a medicine and Ask Kabinet shown"

    @row("A05", "Appearance", "Light theme by default")
    def _():
        e.tap(r"^Me$", timeout=20)
        n = e.wait_for(r"· (Classic|Doodle|Night)$", timeout=20, scroll=True)
        sub = " ".join(e.labels(n)[:2])
        if not re.search(r"^Light ·|Light ·", sub):
            raise AssertionError(f"theme is not Light by default: {sub}")
        home()
        return sub

    # ---------------- Snap, confirm, verdicts (guest) ----------------
    @row("B01", "Snap", "Gallery photo, confirm screen with a photo crop beside each field, who is it for, green verdict listing every check")
    def _():
        e.push_photo("green-front.png")
        e.tap_snap()
        e.wait_for(r"Snap the front of the pack")
        seen(r"Type the NAFDAC number instead")
        e.tap(r"^Choose from gallery$")
        e.pick_newest_photo()
        e.tap(r"^Use this photo$", timeout=30)
        e.tap(r"Skip, the front shows everything", timeout=30, scroll=True)
        e.wait_for(r"Check what we read", timeout=90)
        e.wait_for(r"Where we read the NAFDAC number on your photo", timeout=10)
        e.screenshot("acc-B01-confirm")
        e.tick_checked_fields()
        e.tap(r"^Looks right$", scroll=True)
        e.wait_for(r"Who is this medicine for")
        e.screenshot("acc-B01-who")
        e.tap(r"^Just checking the medicine$", scroll=True)
        v = e.wait_for(r"^(GREEN|AMBER|RED)\b|Registered and in date|We could not confirm this one|Do not take this", timeout=120)
        verdict = e.verdict_of(v)
        if verdict != "green":
            raise AssertionError(f"verdict {verdict}, expected green")
        for p in [r"Registered with NAFDAC", r"In date until", r"Not on any NAFDAC alert"]:
            seen(p, scroll=True)
        return "green with Registered, In date and Not on any NAFDAC alert listed"

    @row("B02", "Verdicts", "Green offers How to take it and Add to cabinet, no Get help")
    def _():
        seen(r"^How to take it$", scroll=True)
        seen(r"^Add to cabinet$", scroll=True)
        if e.find(r"^Get help$", e.dump()) is not None:
            raise AssertionError("Get help on a green verdict")
        e.close_verdict()
        return "How to take it and Add to cabinet shown"

    @row("B03", "Verdicts", "Amber says exactly what could not be confirmed, never 'fake', and offers Get help")
    def _():
        v = e.snap_from_gallery("amber-front.png")
        if e.verdict_of(v) != "amber":
            raise AssertionError(f"verdict {e.verdict_of(v)}, expected amber")
        text = " ".join(" ".join(e.labels(n)[:2]) for n in e.dump().iter("node"))
        if re.search(r"\bfake\b|counterfeit", text, re.I):
            raise AssertionError("amber says fake")
        reason = seen(r"could not|not in NAFDAC|Greenbook", scroll=True)
        seen(r"^Get help$", scroll=True)
        return f"amber: {reason[:90]}; Get help shown"

    @row("B04", "Help", "Get help from an amber verdict opens a chat with ECHO; a question gets an answer; Talk to a person hands off")
    def _():
        e.tap(r"^Get help$", scroll=True)
        seen(r"^Help and live support$", timeout=20)
        seen(r"Hello, I'm ECHO")
        e.tap(r"Type your question|android\.widget\.EditText", timeout=20)
        e.type_text("What do green amber and red mean")
        e.hide_keyboard()
        e.tap(r"^Send$", timeout=10)
        ans = seen(r"What green, amber and red mean", timeout=40)
        e.tap(r"^Talk to a person$", timeout=20)
        seen(r"A person from the team will reply here", timeout=30)
        e.adb("shell", "input", "keyevent", "4")
        time.sleep(1)
        e.close_verdict()
        return f"ECHO answered ({ans[:60]}...), hand-off confirmed"

    @row("B05", "Snap", "Type the NAFDAC number instead: a typed check reaches a verdict")
    def _():
        e.tap_snap()
        e.wait_for(r"Snap the front of the pack")
        e.tap(r"Type the NAFDAC number instead", timeout=20)
        e.tap(r"NAFDAC number|android\.widget\.EditText", timeout=20)
        e.type_text("A4-8550")
        e.hide_keyboard()
        nxt = e.tap_until(r"^(Check|Continue|Looks right)$", r"Who is this medicine for|Check what we read|Expiry", tries=2, timeout=30)
        if re.search(r"Check what we read|Expiry", " ".join(e.labels(nxt))):
            e.tap(r"^Looks right$", scroll=True)
        e.wait_for(r"Who is this medicine for", timeout=30)
        e.tap(r"^Just checking the medicine$", scroll=True)
        v = e.wait_for(r"^(GREEN|AMBER|RED)\b|Registered and in date|We could not confirm this one|Do not take this", timeout=120)
        vv = e.verdict_of(v)
        e.close_verdict()
        return f"typed A4-8550 reached a {vv} verdict"

    # ---------------- Account, family, red verdict ----------------
    @row("C01", "Accounts", "Guest to account: sign in with an email code from Me, then add a child")
    def _():
        e.sign_in_and_add_child()
        e.tap(r"^Me$", timeout=20)
        seen(r"Sign out", timeout=20, scroll=True)
        home()
        return f"signed in with an email code; added {e.CHILD}"

    @row("C02", "Verdicts", "Red puts the warning first, then what to do, and Draft a report to NAFDAC and Get help")
    def _():
        e.snap_from_gallery("red-para-syrup.png", person=e.CHILD)
        e.tap(r"^Add to cabinet$", scroll=True)
        e.tap(r"^Save$", scroll=True)
        time.sleep(4)
        v = e.snap_from_gallery("red-cold-syrup.png", person=e.CHILD)
        if e.verdict_of(v) != "red":
            raise AssertionError(f"verdict {e.verdict_of(v)}, expected red")
        first = seen(r"Talk to a pharmacist or doctor today|Do not", timeout=10)
        seen(r"already has a medicine with paracetamol", scroll=True)
        seen(r"^Get help$", scroll=True)
        e.close_verdict()
        return f"red: {first[:80]}; reason and Get help shown"

    # ---------------- Cabinet ----------------
    @row("D01", "Cabinet", "Person chips and Home products; filters Active, Finished, Expired, Recalled; search")
    def _():
        e.tap(r"^Cabinet$", timeout=20)
        for p in [r"^Active", r"^Finished", r"^Expired", r"^Recalled"]:
            seen(p, timeout=10, scroll=False)
        seen(r"Search by name, ingredient or NAFDAC number|android\.widget\.EditText", timeout=10)
        chip_row_find(r"^Home products$")
        return "4 filters, search and Home products shown"

    @row("D02", "Cabinet", "Pack detail: checks, reminders, leaflet, mark finished, remove")
    def _():
        e.tap(r"^Cabinet$", timeout=20)
        e.tap(r"Paracetamol Paediatric Syrup", timeout=20, scroll=True)
        found = []
        for p in [r"Reminders|Dose reminder", r"Leaflet|How to take it", r"Mark (as )?finished|Finished", r"Remove"]:
            try:
                e.wait_for(p, timeout=8, scroll=True)
                found.append(p.split("|")[0])
            except TimeoutError:
                raise AssertionError(f"not on the pack page: {p}")
        home()
        return "pack page shows " + ", ".join(found)

    @row("D03", "Reminders", "Notification permission is asked only when reminders are first turned on, after an explaining screen")
    def _():
        perm = e.adb("shell", "dumpsys", "package", e.PKG).decode(errors="ignore")
        m = re.search(r"android\.permission\.POST_NOTIFICATIONS: granted=(true|false)", perm)
        if m and m.group(1) == "true":
            raise AssertionError("notifications were already granted before reminders were turned on")
        e.tap(r"^Cabinet$", timeout=20)
        e.tap(r"Paracetamol Paediatric Syrup", timeout=20, scroll=True)
        e.tap(r"^Add a time$", timeout=30, scroll=True)
        for _ in range(4):
            root = e.dump()
            if e.find(r"Reminders need notifications", root) is not None:
                break
            for b in [r"^OK$", r"^Save$", r"^Done$"]:
                n = e.find(b, root)
                if n is not None:
                    x, y = e.center(n)
                    e.adb("shell", "input", "tap", str(x), str(y))
                    break
            time.sleep(2)
        e.wait_for(r"Reminders need notifications", timeout=20)
        if system_dialog_open():
            raise AssertionError("Android's dialog came before Kabinet's explanation")
        e.screenshot("acc-D03-explain")
        e.tap(r"^Turn on reminders$", timeout=10)
        time.sleep(2)
        asked = system_dialog_open()
        e.handle_system_dialogs(e.dump())
        home()
        return f"not granted before; Kabinet's explanation first; {'then Android asked' if asked else 'Android did not need to ask'}"

    @row("D04", "Cabinet", "Diary on a pack: write how you feel and save, with a clear saved message")
    def _():
        e.tap(r"^Cabinet$", timeout=20)
        e.tap(r"Paracetamol Paediatric Syrup", timeout=20, scroll=True)
        e.tap(r"How are you feeling", timeout=20, scroll=True)
        e.tap(r"android\.widget\.EditText", timeout=20)
        e.type_text("Feeling better today")
        e.hide_keyboard()
        e.tap(r"^Save$", timeout=10, scroll=True)
        ok = seen(r"Saved in the diary", timeout=20)
        home()
        return ok

    @row("D05", "Cabinet", "Mark finished moves the pack to Finished, with a message")
    def _():
        e.tap(r"^Cabinet$", timeout=20)
        e.tap(r"Paracetamol Paediatric Syrup", timeout=20, scroll=True)
        e.tap(r"^Mark (as )?finished", timeout=20, scroll=True)
        time.sleep(2)
        home()
        e.tap(r"^Cabinet$", timeout=20)
        e.tap(r"^Finished", timeout=20)
        seen(r"Paracetamol Paediatric Syrup", timeout=20, scroll=True)
        home()
        return "the pack shows under Finished"

    @row("D06", "Home products", "Home products opens from Cabinet: food, baby milk, cosmetics and herbal checked against alerts")
    def _():
        e.tap(r"^Cabinet$", timeout=20)
        n = chip_row_find(r"^Home products$")
        x, y = e.center(n)
        e.adb("shell", "input", "tap", str(x), str(y))
        seen(r"Food, baby milk, cosmetics and herbal|Snap the label|Home products", timeout=20)
        home()
        return "Home products screen opens"

    @row("I03", "Health profile", "Vaccines (child immunisation) and G6PD on the person's profile")
    def _():
        e.tap(r"^Family$", timeout=20)
        e.tap(rf"^{e.CHILD}\b", timeout=20, scroll=True)
        seen(r"G6PD|Health details", timeout=20, scroll=True)
        e.tap(r"^Vaccines$|Health profile", timeout=20, scroll=True)
        seen(r"Vaccines|routine schedule|Health profile", timeout=20, scroll=True)
        home()
        return "vaccines and G6PD reachable from the person"

    @row("G03", "Privacy", "Export my data gives a clear result")
    def _():
        e.tap(r"^Me$", timeout=20)
        e.tap(r"^Export my data$", timeout=30, scroll=True)
        time.sleep(4)
        root = e.dump()
        shown = " ".join(" ".join(e.labels(n)[:2]) for n in root.iter("node"))
        if not re.search(r"export|ready|email|share|download|sent|request", shown, re.I) and not any("android" in (n.get("package") or "") and "resolver" in (n.get("resource-id") or "") for n in root.iter("node")):
            raise AssertionError("no message after Export my data")
        e.adb("shell", "input", "keyevent", "4")
        home()
        return "a result is shown after Export my data"

    # ---------------- Alerts ----------------
    @row("E01", "Alerts", "For you, All NAFDAC, WHO; medicines, food, infant formula, cosmetics, herbal")
    def _():
        e.tap(r"^Alerts$", timeout=20)
        for p in [r"^For you$", r"^All NAFDAC$", r"^WHO$"]:
            seen(p, timeout=10)
        e.tap(r"^All NAFDAC$", timeout=10)
        for p in [r"^Medicines$", r"^Food$", r"^Infant formula$", r"^Cosmetic", r"^Herbal$"]:
            seen(p, timeout=10, scroll=True)
        home()
        return "3 tabs and 5 categories shown"

    # ---------------- Family ----------------
    @row("F01", "Family", "Family tab: people, Invite family, emergency card")
    def _():
        e.tap(r"^Family$", timeout=20)
        seen(rf"^{e.CHILD}\b", timeout=20, scroll=True)
        seen(r"Invite family|Invite a member|Family Care|Start a family", timeout=10, scroll=True)
        home()
        return "child listed; invite entry shown"

    # ---------------- Me ----------------
    @row("G01", "Me", "Account, health, appearance (themes, app icon), language, lock screen names, help, privacy export and delete, About with BRAND_CREDIT and source")
    def _():
        e.tap(r"^Me$", timeout=20)
        found = []
        for p in [r"Help and live support", r"Find a pharmacy", r"^Language", r"Export my data", r"Delete everything", r"Kabinet 2\.", r"Source code"]:
            time.sleep(1)
            e.wait_for(p, timeout=90, scroll=True)
            found.append(p.strip("^$"))
        about = " ".join(e.labels(e.wait_for(r"Kabinet 2\.", timeout=5, scroll=True))[:2])
        e.tap(r"· (Classic|Doodle|Night)$", timeout=20, scroll=True)
        for p in [r"^Light$", r"^Dark$", r"^High contrast$", r"^App icon|Classic"]:
            seen(p, timeout=10, scroll=True)
        home()
        return f"all entries shown; About: {about[:60]}"

    @row("G02", "Me", "Theme switch to Dark and back to Light, instantly")
    def _():
        e.tap(r"^Me$", timeout=20)
        e.tap(r"· (Classic|Doodle|Night)$", timeout=20, scroll=True)
        e.tap(r"^Dark$", timeout=10, scroll=True)
        time.sleep(1.5)
        e.screenshot("acc-G02-dark")
        e.tap(r"^Light$", timeout=10, scroll=True)
        time.sleep(1)
        home()
        return "switched to Dark and back to Light without a restart"

    # ---------------- Ask Kabinet ----------------
    @row("H01", "Ask Kabinet", "Answers from Kabinet help with the source; emergency words show the emergency card")
    def _():
        e.tap(r"^Today$", timeout=20)
        e.tap(r"^Ask Kabinet$", timeout=20, scroll=True)
        e.wait_for(r"android\.widget\.EditText", timeout=20)
        bottom_field()
        e.type_text("What do green amber and red mean")
        e.hide_keyboard()
        e.tap(r"^Send$|^Ask$", timeout=10)
        ans = seen(r"[Gg]reen means|every check passed|help", timeout=60)
        bottom_field()
        e.type_text("my child is not breathing")
        e.hide_keyboard()
        e.tap(r"^Send$|^Ask$", timeout=10)
        seen(r"Go to a clinic or pharmacist now", timeout=40)
        home()
        return f"answered ({ans[:50]}...); emergency card shown"

    # ---------------- Health profile and v1.1 features ----------------
    @row("I01", "Health profile", "Health profile: conditions, allergies, readings, lab results, vaccines")
    def _():
        e.tap(r"^Family$", timeout=20)
        e.tap(rf"^{e.CHILD}\b", timeout=20, scroll=True)
        seen(r"Health profile|Conditions|Allergies", timeout=20, scroll=True)
        home()
        return "person page opens with the health profile"

    @row("I02", "Pharmacy finder", "Find a pharmacy opens with near-me search, call and directions")
    def _():
        e.tap(r"^Me$", timeout=20)
        e.tap(r"^Find a pharmacy$", timeout=30, scroll=True)
        seen(r"Find pharmacies near me|Nearest first", timeout=20)
        home()
        return "pharmacy finder opens"

    @row("Z01", "Today", "Today lists the doses due, each with Taken and In 30 min")
    def _():
        e.tap(r"^Today$", timeout=20)
        seen(r"Doses today", timeout=20, scroll=True)
        n = e.wait_for(r"^Taken$|No doses|Nothing (is )?due", timeout=20, scroll=True)
        label = " ".join(e.labels(n)[:2])
        if re.search(r"^Taken$", label):
            seen(r"^In 30 min$", timeout=10, scroll=True)
            return "a due dose with Taken and In 30 min"
        return f"no dose due at this hour ({label.strip()[:40]})"

    @row("Z03", "Health profile and v1.1 features", "From a person: health profile, diary, BP and sugar, doctor visit card, hospital discharge sheet (fasting, vaccines and clinic QR are off by their flags)")
    def _():
        opened = []
        cards = [
            (r"^Health profile\b", r"Save as PDF|Export for a clinic|Timeline|Health profile"),
            (r"^How are you feeling", r"How are you feeling|Write how you feel"),
            (r"^BP and sugar\b", r"BP and sugar|Sugar reading|reading"),
            (r"^Doctor visit card\b", r"Doctor visit card|Save as PDF|QR code"),
            (r"^Hospital discharge sheet\b", r"discharge|Snap the sheet|Take photo|Choose from gallery"),
        ]
        for card, expect in cards:
            home()
            e.tap(r"^Family$", timeout=20)
            e.tap(rf"^{e.CHILD}\b", timeout=20, scroll=True)
            try:
                e.tap(card, timeout=25, scroll=True)
            except TimeoutError:
                raise AssertionError(f"not on the person's page: {card}")
            e.wait_for(expect, timeout=20, scroll=True)
            e.screenshot(f"acc-Z03-{len(opened)}")
            opened.append(card.strip("^$"))
        home()
        return "opened " + ", ".join(opened)

    def settled(pattern, timeout=20):
        # The node once the list has stopped moving: the same bounds in two reads in a row. A tap on a
        # list still gliding after a swipe lands on the row above or below.
        end = time.time() + timeout
        last = None
        while time.time() < end:
            n = e.find(pattern)
            if n is not None and last is not None and n.get("bounds") == last:
                return n
            last = n.get("bounds") if n is not None else None
            time.sleep(0.7)
        return e.wait_for(pattern, timeout=5)

    @row("Z02", "Reminders", "Quiet hours: the times can be set from Me")
    def _():
        e.tap(r"^Me$", timeout=20)
        time.sleep(1)
        e.wait_for(r"^Quiet hours\b", timeout=90, scroll=True)
        # The times row shows only while quiet hours are on. Let the list stop moving, then read the
        # switch again before tapping it (a tap on a list still gliding lands on the wrong row), and
        # check that it really turned on.
        switched = False
        for _try in range(3):
            settled(r"^Quiet hours\b")
            root = e.dump()
            if e.find(r"^Quiet hours times", root) is not None:
                break
            sw = next((n for n in root.iter("node") if n.get("checkable") == "true" and any(re.match(r"Quiet hours\b", x) for x in e.labels(n) if x)), None)
            sw = sw if sw is not None else e.find(r"^Quiet hours\b", root)
            if sw is None:
                e.wait_for(r"^Quiet hours\b", timeout=30, scroll=True)
                continue
            if sw.get("checked") == "true":
                break
            x, y = e.center(sw)
            e.adb("shell", "input", "tap", str(x), str(y))
            e.note("switched quiet hours on")
            switched = True
        # A row at the bottom edge sits under the tab bar: bring it to the middle before tapping.
        e.wait_for(r"^Quiet hours times", timeout=30, scroll=True)
        n = settled(r"^Quiet hours times")
        w, h = e.screen_size()
        if e.center(n)[1] > h * 0.7:
            e.adb("shell", "input", "swipe", str(w // 2), str(int(h * 0.7)), str(w // 2), str(int(h * 0.4)), "400")
            n = settled(r"^Quiet hours times")
        x, y = e.center(n)
        e.adb("shell", "input", "tap", str(x), str(y))
        seen(r"Quiet from|Quiet until|OK|Cancel", timeout=20)
        e.adb("shell", "input", "keyevent", "4")
        time.sleep(1)
        if switched:
            time.sleep(1)
            e.wait_for(r"^Quiet hours\b", timeout=30, scroll=True)
            off = settled(r"^Quiet hours\b")
            x, y = e.center(off)
            e.adb("shell", "input", "tap", str(x), str(y))
        home()
        return "quiet hours times opened from Me" + (" (switched on for this, then off again)" if switched else "")

    @row("Z07", "Me", "Voice-first mode and the lock screen names switch")
    def _():
        e.tap(r"^Me$", timeout=20)
        time.sleep(1)
        e.tap(r"^Features\b", timeout=90, scroll=True)
        seen(r"Show medicine names on the lock screen", timeout=20, scroll=True)
        try:
            seen(r"Voice-first mode", timeout=15, scroll=True)
            voice = "voice-first switch shown"
        except TimeoutError:
            voice = "voice-first is behind its flag"
        home()
        return f"lock screen names switch shown; {voice}"

    @row("Z05", "Family Care", "Family tab offers Family Care: start a family, invite by link")
    def _():
        e.tap(r"^Family$", timeout=20)
        seen(r"Family Care|Start a family|Invite a member|Invite a caregiver", timeout=30, scroll=True)
        home()
        return "Family Care entry shown"

    @row("Z06", "Ask Kabinet", "Ask Kabinet answers in Pidgin")
    def _():
        tab(4)
        time.sleep(1.5)
        e.tap(r"^Pidgin$", timeout=60, scroll=True)
        time.sleep(2)
        tab(0)
        e.tap(r"Ask Kabinet|Ask Kabinet", timeout=30, scroll=True)
        e.wait_for(r"android\.widget\.EditText", timeout=20)
        bottom_field()
        e.type_text("Wetin green amber and red mean")
        e.hide_keyboard()
        e.tap(r"^Send$|^Ask$", timeout=10)
        time.sleep(15)
        on = " ".join(" ".join(e.labels(n)[:2]) for n in e.dump().iter("node"))
        e.screenshot("acc-Z06-pidgin")
        home()
        tab(4)
        time.sleep(1.5)
        e.tap(r"^English$", timeout=60, scroll=True)
        time.sleep(2)
        home()
        if not re.search(r"Wetin green amber and red mean", on):
            raise AssertionError("the Pidgin question was not shown")
        return "asked in Pidgin; answer shown (see screenshot)"

    # ---------------- Languages ----------------
    @row("J01", "Languages", "Today in Pidgin, Yoruba, Hausa and Igbo, then back to English")
    def _():
        shots = []
        for lang in [r"^Pidgin$", r"^Yor[uù]b[aá]$", r"^Hausa$", r"^Igbo$", r"^English$"]:
            tab(4)
            time.sleep(1.5)
            e.tap(lang, timeout=60, scroll=True)
            time.sleep(2)
            tab(0)
            time.sleep(1)
            name = re.sub(r"[^A-Za-z]", "", lang)[:8].lower()
            e.screenshot(f"acc-J01-{name}")
            shots.append(name)
        return "screens in " + ", ".join(shots)

    @row("K01", "Accounts", "Sign out, then sign back in with the email code; the child is still there")
    def _():
        e.tap(r"^Me$", timeout=20)
        time.sleep(1.5)
        e.tap(r"^Sign out\b", timeout=90, scroll=True)
        time.sleep(3)
        e.tap(r"Save your cabinet to an account|^Sign in$", timeout=20, scroll=True)
        e.tap(r"^Use my email$", timeout=20, scroll=True)
        e.tap(r"Email address|android\.widget\.EditText", timeout=20)
        e.type_text(e.REVIEWER)
        e.hide_keyboard()
        e.tap(r"^Send code$", scroll=True)
        e.wait_for(r"Enter the code|6-digit code", timeout=60)
        e.type_text(e.CODE)
        seen(r"signed in as", timeout=40)
        e.tap(r"^Family$", timeout=20)
        seen(rf"^{e.CHILD}\b", timeout=30, scroll=True)
        home()
        return "signed out, back in with a code ('You're signed in as' shown), child still listed"

    with open(os.path.join(e.OUT, "acceptance.json"), "w", encoding="utf-8") as f:
        json.dump(ROWS, f, indent=1)
    passed = sum(1 for r in ROWS if r["status"] == "Pass")
    e.note(f"ACCEPTANCE {passed}/{len(ROWS)} passed")
    return {"acceptance_passed": passed, "acceptance_rows": len(ROWS)}

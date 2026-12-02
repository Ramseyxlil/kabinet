# Glitch audit (v2.0 Phase 1)

Run on 2 Dec 2026 on an Android 13 (API 33, Google APIs, x86_64) emulator with the emulated camera, against the released v1.1.0 APK and then against the fixed build. Driver: `app/tool/glitch_audit.py`, which opens the app every way a user can and records, without asserting anything, a screenshot at 0.5 s and 3 to 5 s, a screen recording, the screen it landed on, the number of `MainActivity` instances and Kabinet tasks, any permission dialog, and the notifications Android shows. Raw output (screenshots, recordings, `audit.json`, logcat) is kept with the Phase 1 working files, not in the repo, because it shows the reviewer test account.

## Launch paths

| Path | v1.1.0 | Fixed build |
| --- | --- | --- |
| Icon, fresh install | Welcome, 1 activity | Welcome, 1 activity |
| Icon again while open | Same screen, 1 activity | Same screen, 1 activity |
| Icon from home (warm) | Today, 1 activity | Today, 1 activity |
| Icon after force stop | Today, 1 activity | Today, 1 activity |
| Icon after update | Today, 1 activity | Today, 1 activity |
| Icon after reboot | Today, 1 activity | Today, 1 activity |
| Widget tap | Today, **2 activities** (second copy of the app) | Screen kept, 1 activity |
| Invite link (`kabinet://join/...`) | Join screen, **3 activities** | Join screen, 1 activity |
| Dose notification tap (warm, cold) | Covered by the launch-path CI job; not reached in this audit (see below) | Dose screen, 1 activity; Back goes to Today |
| Icon after Snap was left with Back (front photo taken), then force stop | Camera could open on launch | Today, never the camera |
| First save with reminder times | System prompt at every launch | The "Reminders need notifications" screen, then one system prompt; none at launch |
| Test push from the server | Grey square, Miscellaneous channel | Kabinet glyph, NAFDAC alerts channel, private on the lock screen, shown once |

## Glitches found and their causes

| # | Glitch | Cause | Fix |
| --- | --- | --- | --- |
| 1 | A widget tap or a link opens a second copy of the app (Known issue 1). The user loses the screen they were on. | On Android 13 a widget or link start places `LaunchActivity` inside Kabinet's own task, so it found no "other" task and started a new `MainActivity` on top of the live one (log: `tasks=1 existing=false`, then two `MainActivity` records in one task). | `LaunchActivity` checks the live `MainActivity` first, in any task, and hands it the intent (`deliver`, the same path as `onNewIntent`). It starts `MainActivity` only when none is alive, with `CLEAR_TOP` and `SINGLE_TOP`, so a destroyed one in the task is reused. |
| 2 | The camera opens by itself on launch. | `main.dart` pushed the camera on every start when a front photo was saved on disk. The photo was cleared only by the in-app back button, so leaving Snap with the system Back, Home or swiping the app away left it there for 24 hours. | The app never opens the camera at launch. Any pop of the Snap screen clears the photo. If Android itself closed the app mid-snap, Today shows "Continue your snap?" with Continue and Discard. |
| 3 | A system permission dialog over the app on every launch. | Push setup called `FirebaseMessaging.requestPermission()` on each start, and onboarding asked again. | No prompt at launch or in onboarding. The first time reminders are set (saving a pack with times, or the Settings switch), a screen explains why, then Android asks once. |
| 4 | The camera permission prompt comes back after the user says no (pressing Back on it counts as no). | When the dialog closes the app resumes, and the camera screen opened the camera again on every resume, which asks again. | After an error the camera opens again only when the user taps Retry. |
| 5 | Server pushes show a grey square in the status bar and land in a "Miscellaneous" channel. | No `default_notification_icon` or channel for Firebase, and the server named only two channels. | A white Kabinet glyph (`ic_stat_kabinet`) for every notification and push, Firebase defaults in the manifest, and six named channels the server and app share (doses, quiet-hours doses, follow-ups, NAFDAC alerts, family, updates). |
| 6 | The same recall can show twice. | A push shown by the system, the app's foreground copy and the 3-hourly background check each used a different, unstable id (`String.hashCode`). | Every notification about one thing carries the same Android tag (for example `alert:<id>`) with id 0, which is what Firebase uses, so later copies replace earlier ones. |
| 7 | Taken and Snooze on a reminder open the app. | The actions were declared with `showsUserInterface: true`. | Both run in the background (saved through the API, or queued offline in the same queue as the widget). The dose payload now carries its time slot. |
| 8 | After a notification tap, Back returns to whatever was open (for example the camera), not to Today. | The tapped screen was pushed on top of the current route. | A tap closes any open flow, selects Today, then opens the screen it asked for. |
| 9 | Reminders for several medicines at the same time stack as separate entries; no quiet hours. | No group key or summary; no quiet hours. | Reminders share a group with a silent summary when two or more fall at the same minute. Quiet hours (default 22:00 to 07:00): dose reminders arrive silently on their own channel, and check-ins and expiry notes move to the end of the quiet hours. NAFDAC alerts always sound. |
| 10 | Dark screens on phones set to dark mode. | The theme defaulted to the system setting. | Light by default on every phone; Dark and High contrast only when chosen. |
| 11 | The snap-flow widget test failed now and then in CI. | It pumped a fixed number of frames while the front photo was being written to disk. | It now pumps until the side step is on screen. |

Notes:

- The audit driver could not sign in on the v1.1.0 build because of glitch 4, so the dose notification and push checks on that build come from the launch-path CI job and the code reading above. The fixed build is audited end to end: every path lands on the right screen with one activity and one task, and logcat shows no crash.
- A real test push through the new Notification Hubs namespace was accepted for the reviewer account's 76 devices.

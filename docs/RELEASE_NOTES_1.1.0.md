Kabinet 1.1.0 (code 6). Pre-release: signed AAB and APK from CI run 45044871013 (commit ac550e2). Nothing uploaded to Google Play.

Fixes: camera second photo, Save and Mark as finished (notification id overflow), specific error messages with codes, the notification tap that showed onboarding, one app instance per notification tap, the Android 13 start block, pushes to accounts with more than 20 devices, navigation and layout glitches.

New, each behind its own admin flag with the agreed defaults: Family Care, app icons, themes, refill, clash watch, diary, BP and sugar, doctor visit card (clinic QR off), fasting (off), monthly sweep, voice-first, widget, weekly voice summary, G6PD (off), antibiotic course, malaria test question, discharge mode, Google Play billing (paywall off), admin rebuild.

Known issues:
1. The launcher icon can open a second copy of the app on a fresh Today (LaunchActivity required numActivities > 0, which Android does not always fill in). Fixed in c71a8f3, not in this build; ships as 1.1.1 after the API 33 launch-path check passes.
2. Emulator snapshot caching broke the camera jobs (snapshot made with the camera off, restored with it on). Test setup only; fixed in c71a8f3, to be confirmed.
3. The full emulator matrix is not yet green and must be before Play submission.

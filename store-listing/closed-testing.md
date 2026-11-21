# Closed testing, step by step

New personal developer accounts must run a closed test with **at least 12 testers who stay opted in for 14 days in a row** before they can apply for production. Aim for 15 to 20 testers, so a few dropping out does not reset the clock.

## 1. Make the tester group

1. Go to https://groups.google.com and create a group, for example `kabinet-testers@googlegroups.com`.
2. Settings: "Who can join": invited users only. "Who can view members": group managers.
3. Invite 15 to 20 people with Android phones and a Google account (the Gmail address they use on Play). Family, friends, colleagues, a pharmacist or two.
4. Ask each person to accept the invite.

## 2. Finish the app content forms

In Play Console > Policy > App content, complete: privacy policy URL, app access (`app-access.md`), ads (no), content rating (`content-rating.md`), target audience (`target-audience.md`), data safety (`data-safety.md`), health apps (`health-apps-declaration.md`), government apps (no), financial features (none). Then fill the main store listing from `listing.md` and upload the graphics.

## 3. Set up Play App Signing

On your first upload Play asks you to choose a signing key. Choose **"Use Google-generated key"** (recommended). Your file `kabinet-1.0.0.aab` is signed with the **upload key**. Google keeps the app signing key. If the upload key is ever lost, you can ask Google to reset it. See the report for details.

## 4. Create the closed track and upload

1. Play Console > Test and release > Testing > **Closed testing** > Create track (or use "Alpha").
2. **Testers** tab: choose "Google Groups" and add `kabinet-testers@googlegroups.com`. Add a feedback email or URL (abdulrafiu@izusoft.tech).
3. **Countries**: Nigeria (add others if testers are abroad).
4. **Releases** > Create new release > upload `release/kabinet-1.0.0.aab` (also attached to the GitHub Release `v1.0.0`).
5. Release name `1.0.0 (1)`. Paste the release notes from `listing.md`.
6. Review and **Start rollout to Closed testing**. The first review usually takes a few days.

## 5. Get testers opted in

1. When the track is live, copy the **opt-in link** from the Testers tab ("How testers join your test").
2. Send it to the group. Each tester opens it on their phone, taps "Become a tester", then installs Kabinet from the Play link.
3. Ask testers to keep the app installed and to open it every few days for the full 14 days. Uninstalling is fine as long as they stay opted in, but staying installed gives better feedback.

## 6. Count the days

- Play Console shows the count on the Dashboard ("Testers opted in" and days). The 14 days must be continuous with at least 12 opted in.
- Use the time well: watch admin (`/admin`) for snaps, amber products, output reports and errors. Fix issues and upload new builds to the same closed track (bump the version code each time by pushing a new tag such as `v1.0.1`).

## 7. Apply for production

After 14 days, Dashboard > **Apply for production**. Play asks about the test: how many testers, what feedback you got, what you changed. Answer plainly. Approval usually takes up to a week.

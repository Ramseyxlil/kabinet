# Play Console changes for Kabinet 2.0.0

These are the changes to make in Play Console before or with the 2.0.0 release. Nothing has been uploaded and the paywall stays off. The signed AAB and APK are listed in REPORT.md.

## 1. App content

1. **Data safety** (Policy > App content > Data safety). Update it with the 2.0.0 rows in `data-safety.md`:
   - **Location > Approximate location:** collected, optional, processed ephemerally, App functionality.
   - **App info and performance > Crash logs:** collected, App analytics.
   - **Health and fitness > Health info:** add lab results and vaccines to the description.
   - Then submit the form.
2. **Health apps declaration** (Policy > App content > Health apps). Keep the ticks; paste the updated reviewer notes from `health-apps-declaration.md`.
3. **Privacy policy URL.** No change to the URL. The policy text changed (effective 9 December 2026); there is nothing to re-enter.
4. **App access** (Policy > App content > App access). The reviewer sign-in steps are unchanged. Add one line: "No account is needed to try checks; sign in only for Family Care."
5. **Content rating.** No change: there are no new interactive features between users.
6. **Target audience.** No change (18+).

## 2. Permissions

7. **Approximate location** (ACCESS_COARSE_LOCATION) is new. It is asked only when the user taps "Find a pharmacy". If Play asks for a location declaration, answer: used in the foreground only, on a user action, not stored. There is no background location.

## 3. Store listing

8. **Main store listing.** Paste the new full description and the release notes from `listing.md`. The short description can stay.
9. **Screenshots.** Replace the phone, 7-inch and 10-inch screenshots with the 2.0 ones in `phone-screenshots/`, `tablet-7/` and `tablet-10/` (rendered from the golden tests with fictional data).

## 4. Google Sign-In

10. In the Google Cloud project used for push and Play notifications, create a **Web** OAuth client.
    - Put its client id in the `GOOGLE_OAUTH_CLIENT_IDS` app setting (Bicep parameter `googleOauthClientIds`).
    - Also add the Android OAuth client for package `com.stonfagames.kabinet` with the **Play app signing** SHA-1 (Play Console > Setup > App signing).
    - Until then, "Continue with Google" stays hidden and email sign-in works.

## 5. Monetisation (no change to the paywall)

11. **Subscriptions.** `family_care` with base plans `monthly` and `yearly` and offer `trial` stay as they are. Prices can now be changed from Mission control (Settings, Prices), which calls the Play Developer API. Existing subscribers keep their price.
12. **License testing.** Run one test purchase with a license tester account on a real device, then check that Mission control's Data, Play notifications page shows the new notification.

## 6. Release

13. Bump nothing: the build is version 2.0.0 (code 7).
14. Upload the AAB to the **internal testing** track first. Promote to production yourself when ready. Kabinet's agents never publish to production.

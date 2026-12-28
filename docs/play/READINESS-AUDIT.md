# VibeMatch: Google Play readiness audit

Audited 28 December 2026 against `main` at 98ab4d8 (the branch that carries the
Vercel backend plus the on-device face check) and against the live services the
app points at. Read-only apart from the branch `play-store-prep`, which is local
and unpushed.

Play requirements were checked on Google's own pages on the same day. Sources are
listed at the end.

## What is already in place

- **Package and version.** `com.vibematch.app`, version name 1.0.0, versionCode 1.
  A first upload can use versionCode 1.
- **Target API level.** Expo SDK 57 compiles and targets Android 16 (API level 36).
  Play requires API 36 for new apps and updates since 31 August 2026. No action.
- **Android App Bundle.** `eas.json` already has a `production` profile set to
  `app-bundle`. A local Gradle AAB path did not exist; one is added on the branch.
- **Account deletion, both halves.** In-app deletion in Settings (type DELETE to
  confirm), and a public web page for people who cannot sign in:
  https://social-discovery-app-zeta.vercel.app/delete-account . Play requires both
  for any app that lets people create an account.
- **Privacy policy and terms, publicly reachable over HTTPS:**
  https://thegkc77-afk.github.io/social_discovery_app/privacy.html and
  `.../terms.html`. The policy names the operator, the data collected, retention,
  the processors, children and a contact address. It also states the 18+ rule.
- **Terms acceptance before content.** The sign-up screen requires the 18+ and
  terms checkbox before the code is consumed, and the server enforces it
  (`TERMS_REQUIRED`).
- **User-generated content controls.** In-app reporting of a user or a message and
  in-app blocking with a blocked-users list. Play's UGC policy requires both.
- **18+ age gate.** Client and server both reject a date of birth under 18.
- **No ads, no in-app purchases, no advertising SDK.** No crash-reporting or
  analytics SDK either: `services/analytics.ts` is local-only and unused, and
  Firebase is used only for authentication.
- **No data sharing with third parties.** Google (mail, sign-in), Expo (push) and
  the host are service providers processing on the developer's behalf, which Play
  does not count as sharing.
- **Backend live and healthy today:** `/api/health` returns
  `{"status":"ok","database":"postgres"}`.

## Gaps found

### Fixed on the local branch `play-store-prep`

1. **The app ships Expo's default artwork.** `icon.png`, the adaptive icon
   foreground and background, the monochrome icon and the splash image were all
   the Expo template's blue arrow, and the splash background was Expo blue
   (`#208AEF`). A Play listing cannot use the template icon, and the launcher
   icon is the first thing a reviewer sees. Replaced with the V and heart-dot
   mark already used on the legal pages, in the app's pink, plus a pink splash
   background. Preview images are in the hand-off.
2. **`android.permission.RECORD_AUDIO` was declared but nothing in the app
   records audio.** No audio library is installed and no code calls a recorder.
   Play reviews sensitive permissions and rejects unnecessary ones, and the
   declaration also forces an audio answer in the Data safety form. Removed.
3. **No App Bundle build path.** Only an APK workflow existed, and Play does not
   accept an APK for a new app. Added `.github/workflows/build-aab.yml` (Gradle
   `bundleRelease`, upload-key signing, refuses to build without the keystore)
   and a Google Play section in `client/RELEASE.md` covering versionCode bumps,
   Play App Signing and the Firebase SHA-1 step.

### Not fixed, needs his decision or his account

4. **The privacy policy now contradicts the app.** Section 2 says "Face or
   biometric data. Face verification is not available in this version". Since
   26 December the app runs an on-device face check: a bundled detector and
   recognition model compute a 128-value embedding from the profile photo and the
   selfie and compare them. Nothing is uploaded and no embedding reaches the
   server, so the app's data practice is defensible, but the sentence is false
   and the policy does not describe the processing. Draft replacement text is in
   `PRIVACY-FACE-SECTION-DRAFT.md`. This must be fixed before submission, and the
   Data safety answers below assume it is.
5. **The face check can be skipped.** `verification/index.tsx` has a `skip()`
   that marks the check passed and goes to Explore. If any surface in the app or
   the listing calls a profile "verified", that is a misleading claim under Play's
   Misrepresentation policy. Either remove the skip, or keep the check as an
   optional self-check and never describe it as verification.
6. **Reviewers cannot sign in.** Sign-in is an emailed 6-digit code. A Play
   reviewer has no access to the mailbox, so they cannot reach a single screen
   past login. This blocks review, not just polish. Options in
   `CONSOLE-CHECKLIST.md`; the smallest one is an env-gated review code for one
   seeded account.
7. **The upload keystore uses the debug alias and password.** The build workflow
   swaps his keystore into `debug.keystore`, so the key is signed with alias
   `androiddebugkey` and password `android`. Workable for a first upload, but a
   fresh keystore with a strong password, kept out of the repo, is the right
   thing before the first production release. Free, local, his call.
8. **Google sign-in will break after the first Play upload** unless Play's app
   signing SHA-1 is added to Firebase. Play re-signs the distributed app, so the
   certificate Firebase knows about is no longer the one on the device. Play
   Console shows the new SHA-1 under Setup > App signing; it must be registered
   in the Firebase project (`vibe-f30af`) before the first closed test, or every
   tester sees Google sign-in fail.
9. **Vercel Hobby is for non-commercial use.** A Play listing is commercial, so
   the host needs Vercel Pro (about $20/month) or an equivalent. Also check the
   Neon free tier: profile photos are stored in Postgres, and 0.5 GB will fill.
   Both are his money.
10. **Screenshots.** Play needs at least 2 phone screenshots and the listing
    looks poor with fewer than 5. They must show the real app with real data, so
    they need a build that can sign in, which needs the go-ahead for a build plus
    a way past the OTP. Shot list and sizes are in `SCREENSHOTS.md`.

## Staged order

1. **Now, free:** approve or reject the artwork change and the permission
   removal; fix the privacy policy sentence; decide the reviewer sign-in
   approach; decide whether the face check stays skippable.
2. **Then, still free:** build the signed AAB from `play-store-prep` (local or
   the new workflow), install it on a real phone, and take the screenshots. This
   needs the go-ahead to build.
3. **His account, $25:** register the Play Console account, verify identity, and
   create the app. Paying this fee is his, not something an agent should do.
4. **His account, free:** complete App content (privacy policy URL, deletion URL,
   Data safety, content rating, ads, target audience, Restrict Minor Access,
   app access), upload the AAB to internal testing, then to closed testing.
5. **14 days, 12 testers:** Play requires a closed test with at least 12 testers
   opted in continuously for 14 days before production access for personal
   accounts created after 13 November 2023. Plan for at least two weeks between
   "app created" and "public".
6. **Money, before public launch:** Vercel Pro, and a Neon plan that fits the
   photos.

## Sources

- Target API level: https://support.google.com/googleplay/android-developer/answer/11926878
- Testing requirements for new personal accounts: https://support.google.com/googleplay/android-developer/answer/14151465
- Account deletion: https://support.google.com/googleplay/android-developer/answer/13327111
- Data safety: https://support.google.com/googleplay/android-developer/answer/10787469
- Preview assets and sizes: https://support.google.com/googleplay/android-developer/answer/9866151
- Icon design specifications: https://developer.android.google.cn/distribute/google-play/resources/icon-design-specifications
- User-generated content policy: https://support.google.com/googleplay/android-developer/answer/9876937
- Dating and matchmaking age gating: https://support.google.com/googleplay/android-developer/answer/16838200
- Play Console registration: https://support.google.com/googleplay/android-developer/answer/6112435
- Expo SDK 57 Android versions: https://docs.expo.dev/versions/v57.0.0/

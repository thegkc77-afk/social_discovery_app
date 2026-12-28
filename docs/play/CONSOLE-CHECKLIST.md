# Play Console setup checklist

Everything here is done in Play Console with his Google account. It is written in
the order the console asks for it.

## 0. Account (his, costs money)

- Register at play.google.com/console with the Google account that should own the
  app. US$25 one-time fee, card required.
  (https://support.google.com/googleplay/android-developer/answer/6112435)
- Identity verification: a government ID and, for an individual account, an
  address. Approval can take a couple of days.
- Choose the developer name shown publicly. It becomes the name under the app.

## 1. Create the app

- App name: VibeMatch
- Default language: English (India) or English (United States)
- App or game: App
- Free or paid: Free
- Declarations: accept the developer program policies and US export laws.

## 2. Main store listing

Copy is in `STORE-LISTING.md`. Assets:

| Asset | File | Spec |
| --- | --- | --- |
| App icon | `assets/icon-512.png` | 512x512, 32-bit PNG with alpha, under 1 MB |
| Feature graphic | `assets/feature-graphic-1024x500.png` | 1024x500, 24-bit PNG, no alpha |
| Phone screenshots | not captured yet | 2 to 8, PNG or JPEG, each side 320 to 3840 px, 9:16 portrait |

Screenshots are the one listing asset still missing. They need a build that can
sign in, so they come after the go-ahead. Shot list in `SCREENSHOTS.md`.

## 3. App content: every section and its answer

| Section | Answer |
| --- | --- |
| Privacy policy | https://thegkc77-afk.github.io/social_discovery_app/privacy.html |
| App access | **Needs a decision, see below.** |
| Ads | No ads |
| Content rating | Questionnaire answers in `CONTENT-RATING.md` |
| Target audience and content | 18 and over only. Do not select any child age band. |
| News app | No |
| Data safety | Answers in `DATA-SAFETY.md` |
| Government app | No |
| Financial features | None |
| Health | No health features |
| Restrict Minor Access | Turn on. Required for dating apps. |
| Advertising ID | Not used |
| Photo and video permissions | The app uses the system photo picker, so it does not need broad library access |

## 4. App access: the blocker that stops review

Sign-in is an emailed six-digit code, so a reviewer cannot get past the login
screen. Three ways out, cheapest first:

1. **Env-gated review account (recommended).** Seed one account for review, and
   have the server accept one fixed code for that one address, only when
   `REVIEW_LOGIN_EMAIL` and `REVIEW_LOGIN_CODE` are set in the environment. Off
   by default, rotatable, removed after review. Then App access says: "Sign in
   with this email and this code." Small change, needs his yes because it is a
   deliberate sign-in bypass while it exists.
2. **Continue with Google.** Reviewers can use their own Google account, and the
   instructions say so. No code change, but the reviewer has to finish
   onboarding (photos, location, interests) before reaching anything, which
   invites an "incomplete app" rejection.
3. **Both.** Google sign-in documented, plus the review code as a fallback.

Do not put a real user's credentials in Play Console.

## 5. Upload the bundle

- Build the AAB (`build-aab.yml`, or the Gradle steps in `client/RELEASE.md`).
- Upload it to Internal testing first. Add his own account as a tester and
  install from the Play link. This catches signing and Firebase problems before
  anyone else sees them.
- Then create a Closed test, add at least 12 testers, and leave it running.

## 6. Right after the first upload

- Play Console > Setup > App signing: copy the **app signing key certificate
  SHA-1**.
- Add it to the Firebase project (`vibe-f30af`) as an Android app SHA-1 for
  `com.vibematch.app`. Without it, Continue with Google fails in every build
  Play serves, because Play re-signs the app with its own key.
- Test Google sign-in from the Play-installed build, not from a sideloaded APK.

## 7. Production

- Personal accounts created after 13 November 2023 need a closed test with at
  least 12 testers opted in continuously for 14 days, then an application for
  production access from the Dashboard.
  (https://support.google.com/googleplay/android-developer/answer/14151465)
- Answer the production access questions about the test, the app and readiness.

## 8. Money, separate from the $25

- **Hosting:** Vercel Hobby is for non-commercial use. A public Play listing
  needs Vercel Pro (about US$20 a month) or another host.
- **Database:** photos live in Postgres. Check the Neon plan against the photo
  volume before opening sign-ups.
- **Email:** the sign-in mailbox is a free Gmail account sending through an app
  password. It works today. If volume grows, a transactional email provider is
  the next step, and most charge.

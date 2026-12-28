# Data safety form: answers for Play Console

Answers are written against the app as it stands on `main` (98ab4d8) plus the
permission removal on `play-store-prep`. Play's rule that decides most of this:
"Collect" means transmitting data off the device, and on-device processing that
never leaves the phone does not need to be declared
(https://support.google.com/googleplay/android-developer/answer/10787469).

## Section 1: Data collection and security

| Question | Answer |
| --- | --- |
| Does your app collect or share any of the required user data types? | Yes |
| Is all of the user data collected by your app encrypted in transit? | Yes. Every call to the API is HTTPS; cleartext is not allowed in a release build. |
| Do you provide a way for users to request that their data is deleted? | Yes |

## Section 2: Data types

Every row is **collected, not shared**. Nothing is transferred to a third party
for that party's own use. Google (mail and sign-in), Expo (push) and the host
process data on the developer's behalf, which Play excludes from "sharing".

| Category | Data type | Collected | Optional or required | Purposes |
| --- | --- | --- | --- | --- |
| Personal info | Email address | Yes | Required | App functionality; Account management |
| Personal info | Name | Yes | Required | App functionality |
| Personal info | Other info (date of birth, gender, education, occupation, what you are looking for) | Yes | Required | App functionality; Account management |
| Photos | Photos | Yes | Required | App functionality |
| Location | Approximate location | Yes | Required | App functionality |
| Location | Precise location | Yes | Optional | App functionality |
| Messages | Other in-app messages | Yes | Required | App functionality |
| App activity | Other user-generated content (bio, interests, hobbies, gaming interests, profile prompts) | Yes | Required | App functionality |
| App activity | Other actions (matches, blocks, reports filed, Talk Now sessions) | Yes | Required | App functionality; Fraud prevention, security and compliance |
| Device or other IDs | Device or other IDs (IP address, push notification token) | Yes | Required | App functionality; Fraud prevention, security and compliance |

Notes on the two rows that are easy to get wrong:

- **Precise location is optional** because the app works with a typed city. A
  user who never grants the device location permission still gets Discovery.
  Approximate location is required because a saved place is what makes distance
  work at all.
- **Device or other IDs is required** because the IP address is used to rate-limit
  sign-in codes, which is part of the service working. The push token inside the
  same row only exists if the user allows notifications; Play's form takes one
  optional flag per data type, so the stricter answer is used and the detail is
  recorded here.

If the console offers "Account management" as a purpose, use it for email address
and the account rows. If it does not, "App functionality" is the right fallback.

## Deliberately not declared, and why

- **Face data.** The face check runs entirely on the phone: a bundled detector
  and recognition model compute a 128-value embedding, which is compared locally
  and stored in the device's secure store. No photo, embedding or result is sent
  to the server, and the server has no column for one. Play's rule puts on-device
  processing outside collection. The privacy policy still has to describe it
  (see `PRIVACY-FACE-SECTION-DRAFT.md`).
- **Audio.** No audio is recorded. The unused `RECORD_AUDIO` permission is removed
  on the branch, and no audio library is installed.
- **Contacts, calendar, files, installed apps.** Never read.
- **Financial info.** There is no payment, purchase or subscription in the app.
- **Health and fitness.** Nothing collected.
- **Web browsing history.** No browser surface.
- **Crash logs and diagnostics.** No crash-reporting SDK is installed. Server logs
  hold an IP address and request times; that is declared through Device or other
  IDs rather than as diagnostics.
- **In-app search history.** The app has no search box.
- **Advertising or marketing, personalisation, analytics.** None used. No
  advertising identifier is read.

Judgement call worth his attention: the app asks which genders a person is
interested in. That sits close to Play's "Sexual orientation" data type. It is
declared here inside "Other info" with "what you are looking for", which is
accurate and complete. If review asks, adding "Personal info > Sexual orientation"
is the fallback; do not leave it undeclared if asked.

## Section 3: Data deletion

- Account deletion inside the app: Settings > Delete account, which asks for the
  word DELETE, then deletes the account and its data server-side and signs out.
- Public web page for people who cannot sign in:
  https://social-discovery-app-zeta.vercel.app/delete-account
- Data deleted: profile, photos, interests, saved location, matches, messages,
  meetup invitations, notification tokens, blocks, and reports the user filed.
- Data kept after deletion: a record that a deletion happened, so the same link
  cannot be replayed, plus whatever the host's backups hold until they rotate.
  Both are described in the privacy policy, section 6.
- Additional data deletion request URL: the same `/delete-account` page covers
  account and data deletion together, so no second URL is needed.

## Section 4: Other declarations

- Independent security review: No.
- Committed to the Play Families policy: No. The app is 18+ only.
- Ads: No ads of any kind.
- App access: see `CONSOLE-CHECKLIST.md`, this one needs a decision before
  submission.

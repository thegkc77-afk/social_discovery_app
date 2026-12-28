# Screenshots: shot list and capture method

Play needs at least 2 phone screenshots, allows up to 8, and the listing looks
thin below 5. Spec: PNG or JPEG, up to 8 MB each, each side between 320 and
3840 px, portrait 9:16. Use 1080x1920 or 1080x2400 so the text stays sharp.

Rules that matter: show the real app with real content, do not add marketing
frames or text that is not part of the interface, do not show another person's
identifiable photo without permission, and keep the status bar clean (full
battery, no notifications, no personal email visible).

## Shot list, in listing order

1. **Discovery card.** A profile with a photo, first name, age, distance and a
   couple of interests. This is the screen that explains the app.
2. **Discovery distance.** The distance picker with 1, 2, 5, 10, 15, 20, 30, 50
   and 100 km and one option selected.
3. **Chat with a meetup invitation.** A short conversation plus the invitation
   card with a place and a time.
4. **Profile.** Photos, bio, interests, prompts.
5. **Settings.** Profile visibility, discovery distance, and Delete account
   visible in one frame.

Optional sixth: the Talk Now screen, if it has a live state worth showing.

## How to capture them

The screenshots have to come from a running app with a signed-in account, which
is why they are not in this hand-off yet. Two ways, both need the go-ahead to
build:

**From a phone (best quality, real device).** Install the signed build, sign in
with a test account, fill a profile with two or three of the demo photos, and
take the five screens with the phone's own screenshot button. Crop the status bar
if it shows anything personal.

**From the web build in a headless browser (repeatable).** `npm run build:web`
with `EXPO_PUBLIC_API_URL` pointing at the live API, served locally, then capture
each route at 1080x1920 with a headless browser. Same code as the app, so the
screens are honest. Needs the same signed-in account, and the web build renders a
few native pieces differently (splash, camera, notifications), so check each
frame before using it.

## Where they go

`assets/` next to this file, named `01-discovery.png` through `05-settings.png`,
then uploaded in Play Console under Main store listing > Graphics > Phone
screenshots. Alt text for each is in `STORE-LISTING.md`.

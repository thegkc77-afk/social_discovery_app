# Privacy policy: draft text for the on-device face check

The published policy says face verification is not available. That stopped being
true on 26 December, when the face check landed on `main`. Nothing about the data
practice is wrong (nothing is uploaded), but the sentence is false and the policy
does not describe the processing. This is the replacement text.

Two files carry the policy: `docs/privacy.html` (the public page) and
`client/src/content/legal.ts` (the in-app copy). Both need the same edit, and the
"Last updated" date moves to the day it goes live.

## Replace this bullet, in section 2, under "What we do not collect"

Current:

> Face or biometric data. Face verification is not available in this version, and
> the app does not upload a selfie.

Replacement:

> Face or biometric data sent to us. The app has a face check, but it runs on your
> phone and nothing about it is uploaded. See "The face check" below.

## Add this after section 2

> **The face check**
>
> After you sign in, VibeMatch can ask you to take a selfie so it can compare it
> with your main profile photo. This is a self-check on your own device, not a
> verification badge, and you can skip it.
>
> - Both photos are processed by a face model that is bundled inside the app. It
>   turns each face into a short list of numbers, called an embedding.
> - Your profile photo's embedding is kept in the phone's secure storage. Your
>   selfie, and the camera image it came from, are used in memory for the
>   comparison and are never saved to the phone's gallery or sent anywhere.
> - The comparison, and whether it matched, happen on the phone. We do not
>   receive your selfie, the embedding, the score, or the result. Our servers
>   have no field for any of it.
> - The embedding is replaced when you change your main profile photo, and it is
>   removed when you sign out or delete the app.
> - You can skip the check. Skipping does not limit what you can do in the app.
> - The camera permission is used only for this check and for adding profile
>   photos.

## Also worth a line in section 3 (why we use it)

> To run the on-device face check that compares your selfie with your profile
> photo. It runs only on your phone and we do not receive the result.

## One thing to decide at the same time

The app lets a person skip the check, so no screen and no store text may call a
profile "verified". If a badge is wanted later, the check has to stop being
skippable, and that changes what this section promises.

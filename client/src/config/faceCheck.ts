/**
 * Settings for the on-device face check. Nothing here talks to a server: the
 * reference embedding and every selfie stay on this phone.
 */

/**
 * Run the selfie check once per fresh sign-in, immediately after
 * authentication and before the app opens (his instruction: "Face check har
 * login pe"). It is not an app-foreground check and not a per-screen check.
 * Set to false to turn it off without touching the flow.
 */
export const FACE_CHECK_ON_EVERY_SIGN_IN = true;
/** Selfie attempts allowed before the check stops asking for this session. */
export const MAX_SELFIE_ATTEMPTS = 3;

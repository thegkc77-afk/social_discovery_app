import React from 'react';
import { Redirect } from 'expo-router';

/**
 * The face check is the on-device one at /verification. This route used to hold
 * a static "verification is unavailable" screen, which stopped people reaching
 * the camera entirely; it now sends them to the real check and back into
 * onboarding afterwards.
 */
export default function VerificationIntroScreen() {
  return <Redirect href={'/verification?next=/onboarding/profile-complete' as Parameters<typeof Redirect>[0]['href']} />;
}

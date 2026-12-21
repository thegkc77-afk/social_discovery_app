/**
 * The Terms and the Privacy Policy are published as static pages outside the
 * app, so they open in the phone's browser instead of an in-app screen.
 *
 * EXPO_PUBLIC_LEGAL_BASE_URL can point the app at another host (a custom
 * domain, a staging copy) without touching code.
 */
const DEFAULT_LEGAL_BASE_URL = 'https://thegkc77-afk.github.io/social_discovery_app';

export const LEGAL_BASE_URL = (process.env.EXPO_PUBLIC_LEGAL_BASE_URL || DEFAULT_LEGAL_BASE_URL).replace(/\/+$/, '');

export const TERMS_URL = `${LEGAL_BASE_URL}/terms.html`;
export const PRIVACY_URL = `${LEGAL_BASE_URL}/privacy.html`;

import { Platform } from 'react-native';

/**
 * Firebase web configuration for the VibeMatch project (vibematch-36fb9).
 *
 * These values are public - they ship in every client bundle by design - and
 * they are only the fallback: an EXPO_PUBLIC_FIREBASE_* value always wins, so a
 * different project can be pointed at without touching code.
 */
export const FIREBASE_WEB_CONFIG = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY || 'AIzaSyBtt1vX2bZ43WJxIqZvxjkRrZO4HH5WJ3c',
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN || 'vibematch-36fb9.firebaseapp.com',
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || 'vibematch-36fb9',
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET || 'vibematch-36fb9.firebasestorage.app',
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '675754834075',
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID || '1:675754834075:web:dcd4db7d5299027c712e3e',
  measurementId: process.env.EXPO_PUBLIC_FIREBASE_MEASUREMENT_ID || 'G-2BMTX84MGS',
} as const;

/**
 * The Google client ID the Android build hands to Play Services. It is the
 * Firebase project's web client (client_type 3 in google-services.json), which
 * is what mints a Firebase ID token the API can verify.
 */
export const GOOGLE_WEB_CLIENT_ID =
  process.env.EXPO_PUBLIC_FIREBASE_GOOGLE_WEB_CLIENT_ID ||
  '675754834075-te6uu6lq0rl39ip6dbuka2a8o9472hed.apps.googleusercontent.com';

/**
 * Web uses the Firebase JS SDK's popup. Android uses the native Google sign-in
 * through @react-native-google-signin, configured with google-services.json and
 * the web client ID above. iOS still has no Google provider in this repo
 * (no GoogleService-Info.plist), so the button says so there instead of
 * pretending.
 */
export const GOOGLE_SIGN_IN_SUPPORTED = Platform.OS === 'web' || Platform.OS === 'android';

export const GOOGLE_SIGN_IN_NATIVE_MESSAGE =
  'Google sign-in is not set up in this build yet. Use your email for now.';

export const GOOGLE_SIGN_IN_TERMS_MESSAGE =
  'Tick the 18+ and terms box first, then continue with Google.';

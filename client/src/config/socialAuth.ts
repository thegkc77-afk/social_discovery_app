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
 * The Firebase JS SDK's Google popup only works in a browser. Android and iOS
 * would need the native Google provider, which this repo does not have yet: a
 * google-services.json (Android) or GoogleService-Info.plist (iOS), a Google
 * client ID registered in the Firebase console, and the
 * @react-native-google-signin package (or signInWithRedirect through a webview).
 * Until that exists the button stays visible and says so, instead of pretending.
 */
export const GOOGLE_SIGN_IN_SUPPORTED = Platform.OS === 'web';

export const GOOGLE_SIGN_IN_NATIVE_MESSAGE =
  'Google sign-in on Android and iOS needs the native Google provider (google-services.json plus a Google client ID), which this build does not have yet. Use your email for now.';

export const GOOGLE_SIGN_IN_TERMS_MESSAGE =
  'Tick the 18+ and terms box first, then continue with Google.';

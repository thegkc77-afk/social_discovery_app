import { Platform } from 'react-native';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { firebaseAuth } from './firebase';
import {
  FIREBASE_WEB_CONFIG,
  GOOGLE_SIGN_IN_SUPPORTED,
  GOOGLE_SIGN_IN_NATIVE_MESSAGE,
  GOOGLE_WEB_CLIENT_ID,
} from '../config/socialAuth';

/**
 * Opens Google's account chooser and returns the Firebase ID token for the
 * chosen account. Nothing here creates a VibeMatch session: the token is handed
 * to the API, which verifies it before issuing one.
 *
 * Web uses the Firebase JS SDK's popup. Android uses the native Google sign-in
 * (Play Services) with the project's web client ID, which is what produces a
 * Firebase ID token for the same project the web build uses.
 */
export class GoogleSignInError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleSignInError';
  }
}

export async function requestGoogleIdToken(): Promise<string> {
  if (!GOOGLE_SIGN_IN_SUPPORTED) {
    throw new GoogleSignInError(GOOGLE_SIGN_IN_NATIVE_MESSAGE);
  }

  if (Platform.OS === 'android') {
    return requestNativeGoogleIdToken();
  }

  const auth = firebaseAuth;
  if (!auth) {
    throw new GoogleSignInError('Google sign-in is not configured. Check the EXPO_PUBLIC_FIREBASE_* values.');
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    const credential = await signInWithPopup(auth, provider);
    return await credential.user.getIdToken();
  } catch (error: any) {
    const code = typeof error?.code === 'string' ? error.code : '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new GoogleSignInError('Google sign-in was cancelled.');
    }
    if (code === 'auth/popup-blocked') {
      throw new GoogleSignInError('The browser blocked the Google window. Allow pop-ups for this site and try again.');
    }
    if (code === 'auth/unauthorized-domain') {
      throw new GoogleSignInError('This address is not authorised for Google sign-in in the Firebase console.');
    }
    if (code === 'auth/operation-not-allowed') {
      throw new GoogleSignInError('Google sign-in is not enabled for this Firebase project yet.');
    }
    if (code === 'auth/network-request-failed') {
      throw new GoogleSignInError('Could not reach Google. Check your connection and try again.');
    }
    throw new GoogleSignInError(error?.message || 'Google sign-in failed. Try again.');
  }
}

/**
 * Play Services hands back a Google ID token, whose audience is the web client
 * ID. The API only accepts a Firebase ID token (audience = Firebase project,
 * issuer = securetoken.google.com), so the Google token is exchanged for one
 * here through Firebase's REST sign-in. Doing it over plain fetch keeps the
 * native path free of the JS SDK's React Native persistence setup. The web
 * popup path already returns a Firebase token and is untouched.
 */
async function exchangeForFirebaseIdToken(googleIdToken: string): Promise<string> {
  const apiKey = FIREBASE_WEB_CONFIG.apiKey;
  if (!apiKey) {
    throw new GoogleSignInError('Google sign-in is not configured. Check the EXPO_PUBLIC_FIREBASE_* values.');
  }

  let res: any;
  try {
    res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          postBody: `id_token=${googleIdToken}&providerId=google.com`,
          requestUri: 'http://localhost',
          returnIdpCredential: true,
          returnSecureToken: true,
        }),
      }
    );
  } catch {
    throw new GoogleSignInError('Could not reach Google. Check your connection and try again.');
  }

  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    const code = String(data?.error?.message || '');
    if (code.includes('OPERATION_NOT_ALLOWED')) {
      throw new GoogleSignInError('Google sign-in is not enabled for this Firebase project yet.');
    }
    if (code.includes('API_KEY_INVALID') || code.includes('API key not valid')) {
      throw new GoogleSignInError('Google sign-in is not configured for this build.');
    }
    throw new GoogleSignInError('Google sign-in failed. Try again.');
  }

  const token = typeof data?.idToken === 'string' ? data.idToken : '';
  if (!token) {
    throw new GoogleSignInError('Google did not return a sign-in token. Try again.');
  }
  return token;
}

/**
 * Native path. The module is imported lazily so the web build never evaluates
 * it, and it is configured once with the Firebase project's web client ID.
 */
async function requestNativeGoogleIdToken(): Promise<string> {
  if (!GOOGLE_WEB_CLIENT_ID) {
    throw new GoogleSignInError('Google sign-in is not configured for this build. Check the Firebase client ID.');
  }

  let GoogleSignin: any;
  let statusCodes: any;
  try {
    const mod = await import('@react-native-google-signin/google-signin');
    GoogleSignin = mod.GoogleSignin;
    statusCodes = mod.statusCodes;
  } catch {
    throw new GoogleSignInError('Google sign-in is not available in this build. Install the latest APK and try again.');
  }

  try {
    GoogleSignin.configure({
      webClientId: GOOGLE_WEB_CLIENT_ID,
      scopes: ['profile', 'email'],
      offlineAccess: false,
    });
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });

    const response = await GoogleSignin.signIn();
    if (response?.type !== 'success') {
      throw new GoogleSignInError('Google sign-in was cancelled.');
    }
    const idToken = response.data?.idToken;
    if (!idToken) {
      throw new GoogleSignInError('Google did not return a sign-in token. Try again.');
    }
    return exchangeForFirebaseIdToken(idToken);
  } catch (error: any) {
    if (error instanceof GoogleSignInError) throw error;
    const code = typeof error?.code === 'string' ? error.code : '';
    if (code && statusCodes && code === statusCodes.SIGN_IN_CANCELLED) {
      throw new GoogleSignInError('Google sign-in was cancelled.');
    }
    if (code && statusCodes && code === statusCodes.IN_PROGRESS) {
      throw new GoogleSignInError('Google sign-in is already in progress.');
    }
    if (code && statusCodes && code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
      throw new GoogleSignInError('Google Play Services is missing or out of date on this phone.');
    }
    throw new GoogleSignInError(error?.message || 'Google sign-in failed. Try again.');
  }
}

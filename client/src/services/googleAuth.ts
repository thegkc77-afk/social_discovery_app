import { Platform } from 'react-native';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { firebaseAuth } from './firebase';
import { GOOGLE_SIGN_IN_SUPPORTED, GOOGLE_SIGN_IN_NATIVE_MESSAGE } from '../config/socialAuth';

/**
 * Opens Google's account chooser and returns the Firebase ID token for the
 * chosen account. Nothing here creates a VibeMatch session: the token is handed
 * to the API, which verifies it before issuing one.
 */
export class GoogleSignInError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleSignInError';
  }
}

export async function requestGoogleIdToken(): Promise<string> {
  if (!GOOGLE_SIGN_IN_SUPPORTED || Platform.OS !== 'web') {
    throw new GoogleSignInError(GOOGLE_SIGN_IN_NATIVE_MESSAGE);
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

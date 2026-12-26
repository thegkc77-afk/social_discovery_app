import * as SecureStore from 'expo-secure-store';

/**
 * Storage for the enrolled face embedding. Kept apart from the model code so
 * screens that only need to know whether a check is due never pull the native
 * inference module into their bundle.
 *
 * Only the 128-value embedding is stored, never a photo: 512 bytes of
 * Float32 encoded as base64, well inside SecureStore's per-item limit.
 */

const REFERENCE_KEY = 'vibematch_face_reference_v1';
const REFERENCE_VERSION = 1;

export interface FaceReference {
  photoRef: string;
  vector: Float32Array;
  createdAt: string;
}

const base64ToBytes = (base64: string): Uint8Array => {
  const binary = typeof atob === 'function' ? atob(base64) : '';
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

export const encodeVector = (vector: Float32Array): string => {
  const bytes = new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return typeof btoa === 'function' ? btoa(binary) : '';
};

const decodeVector = (encoded: string): Float32Array => {
  const bytes = base64ToBytes(encoded);
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
};

export async function readReference(): Promise<FaceReference | null> {
  try {
    const stored = await SecureStore.getItemAsync(REFERENCE_KEY);
    if (!stored) return null;
    const parsed = JSON.parse(stored) as { version?: number; photoRef?: string; vector?: string; createdAt?: string };
    if (parsed.version !== REFERENCE_VERSION || !parsed.photoRef || !parsed.vector) return null;
    const vector = decodeVector(parsed.vector);
    if (vector.length !== 128) return null;
    return { photoRef: parsed.photoRef, vector, createdAt: parsed.createdAt ?? '' };
  } catch {
    return null;
  }
}

export async function writeReference(reference: FaceReference): Promise<void> {
  await SecureStore.setItemAsync(REFERENCE_KEY, JSON.stringify({
    version: REFERENCE_VERSION,
    photoRef: reference.photoRef,
    vector: encodeVector(reference.vector),
    createdAt: reference.createdAt,
  }));
}

export async function clearReference(): Promise<void> {
  await SecureStore.deleteItemAsync(REFERENCE_KEY);
}

// Session-only state: a pass does not survive an app restart, so the check runs
// again on the next login. It is kept in memory rather than storage so it can
// never be edited on disk to skip the check.
let passedThisSession = false;
export const markFaceCheckPassed = () => {
  passedThisSession = true;
};
export const hasPassedFaceCheck = () => passedThisSession;

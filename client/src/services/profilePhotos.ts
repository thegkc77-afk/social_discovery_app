import { Platform } from 'react-native';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import type { ImagePickerAsset } from 'expo-image-picker';
import { getApiBaseUrl } from '../config/api';
import { getAccessToken } from '../utils/storage';

export type ProfilePhotoInput = string | ImagePickerAsset;
const maxFileBytes = 5 * 1024 * 1024;
// The photo endpoint sits behind a serverless host that rejects request bodies
// over 4.5 MB with a plain-text 413 before the API ever runs. Phone camera
// files are routinely larger than that, so every upload is shrunk on the
// device first and the whole request is kept comfortably under the limit.
const maxRequestBytes = 3_500_000;
const managedPhoto = /^\/api\/profile\/photos\/[a-f0-9-]{36}\/content$/i;

export const isManagedProfilePhoto = (uri: string) => managedPhoto.test(uri);
export const profilePhotoPreview = (photo: ProfilePhotoInput) => typeof photo === 'string' ? photo : photo.uri;
export const manageablePhotoUrl = (uri: string) => {
  const api = getApiBaseUrl();
  return api && isManagedProfilePhoto(uri) ? api.replace(/\/api\/?$/, '') + uri : '';
};

type PreparedPhoto = { uri: string; name: string; type: string; bytes: number };

const shrinkSteps = [
  { side: 1280, quality: 0.7 },
  { side: 1024, quality: 0.6 },
  { side: 800, quality: 0.5 },
  { side: 640, quality: 0.45 },
];

/**
 * Re-encodes a picked photo to a JPEG that fits `budget` bytes. Falls back to
 * progressively smaller renders; returns the smallest attempt if none fit, so
 * the caller can still report a precise size instead of a generic failure.
 */
async function preparePhoto(asset: ImagePickerAsset, budget: number, index: number): Promise<PreparedPhoto> {
  let last: PreparedPhoto | null = null;
  for (const step of shrinkSteps) {
    const context = ImageManipulator.manipulate(asset.uri);
    // Constrain the longest edge so portraits and landscapes both shrink.
    if ((asset.width || 0) >= (asset.height || 0)) {
      context.resize({ width: step.side });
    } else {
      context.resize({ height: step.side });
    }
    const rendered = await context.renderAsync();
    const saved = await rendered.saveAsync({ compress: step.quality, format: SaveFormat.JPEG, base64: true });
    const base64 = saved.base64 ?? '';
    last = { uri: saved.uri, name: `photo-${index + 1}.jpg`, type: 'image/jpeg', bytes: Math.floor((base64.length * 3) / 4) };
    if (last.bytes <= budget) break;
  }
  if (!last) throw new Error('That photo could not be prepared for upload. Try another one.');
  return last;
}

export async function uploadProfilePhotos(photos: ProfilePhotoInput[], progress?: (fraction: number) => void): Promise<string[]> {
  const token = await getAccessToken();
  const api = getApiBaseUrl();
  if (!token) throw new Error('Sign in to update your photos.');
  if (!api) throw new Error('The photo service is unavailable.');

  const uploadCount = photos.filter((photo) => typeof photo !== 'string').length;
  if (uploadCount === 0) throw new Error('Choose a photo to upload.');
  const perPhotoBudget = Math.max(250_000, Math.floor(maxRequestBytes / uploadCount));

  const form = new FormData();
  const manifest: ({ retain: string } | { upload: number })[] = [];
  let upload = 0;
  let totalBytes = 0;
  for (const photo of photos) {
    if (typeof photo === 'string') {
      manifest.push({ retain: photo });
      continue;
    }
    if (photo.fileSize && photo.fileSize > maxFileBytes) throw new Error('Each photo must be under 5 MB.');
    const prepared = await preparePhoto(photo, perPhotoBudget, upload);
    totalBytes += prepared.bytes;
    if (Platform.OS === 'web') {
      const blob = await (await fetch(prepared.uri)).blob();
      form.append('images', blob, prepared.name);
    } else {
      // React Native FormData accepts a typed device-URI file part, and reads
      // the bytes when the request is sent. The URI never becomes a saved URL.
      form.append('images', { uri: prepared.uri, name: prepared.name, type: prepared.type } as unknown as Blob);
    }
    manifest.push({ upload: upload++ });
  }
  if (totalBytes > maxRequestBytes) {
    throw new Error('Those photos are too large to upload together. Try one at a time.');
  }
  form.append('manifest', JSON.stringify(manifest));

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `${api}/profile/photos`);
    xhr.timeout = 60_000;
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) progress?.(Math.min(1, event.loaded / event.total));
    };
    xhr.onerror = () => reject(new Error('Photos could not be uploaded. Check your connection and retry.'));
    xhr.ontimeout = () => reject(new Error('The photo upload timed out. Please retry.'));
    xhr.onabort = () => reject(new Error('Photo upload was cancelled.'));
    xhr.onload = () => {
      let body: { success?: boolean; data?: unknown; message?: unknown } | null = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && body?.success === true && Array.isArray(body.data)) {
        progress?.(1);
        resolve(body.data as string[]);
        return;
      }
      // The host answers oversized bodies and timeouts with its own plain-text
      // page, so status codes come before any parsed message.
      if (xhr.status === 413) {
        reject(new Error('That photo is too large to upload. Pick a smaller one.'));
        return;
      }
      if (xhr.status === 429) {
        reject(new Error(typeof body?.message === 'string' ? body.message : 'Another upload is in progress. Try again shortly.'));
        return;
      }
      if (xhr.status >= 500) {
        reject(new Error('Photos could not be saved right now. Please retry in a moment.'));
        return;
      }
      reject(new Error(typeof body?.message === 'string' ? body.message : 'Photos could not be saved. Please retry.'));
    };
    xhr.send(form);
  });
}

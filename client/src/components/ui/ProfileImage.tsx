import React, { useEffect, useState } from 'react';
import { Image, ImageProps, Platform } from 'react-native';
import { Image as ExpoImage, type ImageProps as ExpoImageProps } from 'expo-image';
import { isManagedProfilePhoto, manageablePhotoUrl } from '../../services/profilePhotos';
import { getAccessToken } from '../../utils/storage';

type Props = Omit<ImageProps, 'source'> & { uri: string };

type ResolvedSource = { uri: string; headers?: Record<string, string> };

/**
 * Managed profile photos sit behind the API, so each one needs the access token
 * before it can be requested. Reading that token from the keychain once per
 * card made a feed of photos wait on a keychain round trip each and show an
 * empty card until it came back, so the token and the resolved sources are kept
 * in memory for a short while. Nothing is written to disk: the photo cache is
 * memory-only, which keeps private pictures off the device storage.
 */
const TOKEN_TTL_MS = 30_000;
let tokenCache: { token: string | null; at: number } | null = null;
const resolvedSources = new Map<string, ResolvedSource>();
const blobUrls = new Map<string, string>();

async function cachedAccessToken(): Promise<string | null> {
  const now = Date.now();
  if (tokenCache && now - tokenCache.at < TOKEN_TTL_MS) return tokenCache.token;
  const token = await getAccessToken();
  tokenCache = { token, at: now };
  return token;
}

/** Drops cached credentials, for a sign-out or a refreshed session. */
export function forgetProfileImageCache(): void {
  tokenCache = null;
  resolvedSources.clear();
  for (const url of blobUrls.values()) URL.revokeObjectURL(url);
  blobUrls.clear();
}

export default function ProfileImage({ uri, resizeMode, ...props }: Props) {
  const managed = isManagedProfilePhoto(uri);
  const [resolved, setResolved] = useState<{ reference: string; uri: string; headers?: Record<string, string> } | null>(
    () => (resolvedSources.has(uri) ? { reference: uri, ...resolvedSources.get(uri)! } : null)
  );

  useEffect(() => {
    if (!managed) return;
    const known = resolvedSources.get(uri);
    if (known) { setResolved({ reference: uri, ...known }); return; }
    let active = true;
    let createdBlob: string | undefined;
    const controller = new AbortController();
    void (async () => {
      const token = await cachedAccessToken();
      const url = manageablePhotoUrl(uri);
      if (!active || !url || !token) return;
      const headers = { Authorization: `Bearer ${token}` };
      if (Platform.OS === 'web') {
        const response = await fetch(url, { headers, signal: controller.signal, cache: 'no-store' });
        if (!response.ok || !active) return;
        const blob = await response.blob();
        if (!active) return;
        createdBlob = URL.createObjectURL(blob);
        blobUrls.set(uri, createdBlob);
        const entry = { uri: createdBlob };
        resolvedSources.set(uri, entry);
        setResolved({ reference: uri, ...entry });
      } else {
        const entry = { uri: url, headers };
        resolvedSources.set(uri, entry);
        setResolved({ reference: uri, ...entry });
      }
    })().catch(() => { /* expired session, lost connectivity, or unavailable photo */ });
    return () => {
      active = false;
      controller.abort();
      // A blob URL is cached for reuse, so it is not revoked here.
      void createdBlob;
    };
  }, [uri, managed]);

  if (!managed) return <Image {...props} resizeMode={resizeMode} source={{ uri }} />;
  const current = resolved && resolved.reference === uri ? resolved : null;
  if (Platform.OS === 'web') return <Image {...props} resizeMode={resizeMode} source={current ? { uri: current.uri } : undefined} />;
  return (
    <ExpoImage
      style={props.style as ExpoImageProps['style']}
      accessibilityLabel={props.accessibilityLabel}
      source={current ? { uri: current.uri, headers: current.headers } : null}
      // Memory only: a scrolled-away card comes back instantly, and the photo
      // is never written to the device's disk cache.
      cachePolicy="memory"
      recyclingKey={uri}
      contentFit={resizeMode === 'contain' ? 'contain' : 'cover'}
    />
  );
}

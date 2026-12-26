import { Asset } from 'expo-asset';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { InferenceSession, Tensor } from 'onnxruntime-react-native';
import * as jpeg from 'jpeg-js';
import { getAccessToken } from '../utils/storage';
import { manageablePhotoUrl } from './profilePhotos';
import { readReference, writeReference, type FaceReference } from './faceReference';
import {
  DETECT_SIZE,
  EMBED_SIZE,
  MIN_FACE_FRACTION,
  alignFace,
  cosineSimilarity,
  decodeDetections,
  letterbox,
  normalizeVector,
  suppressOverlaps,
  toDetectionTensor,
  toEmbeddingTensor,
  unletterbox,
  type FaceBox,
  type RgbImage,
} from './faceModel';

/**
 * Cosine similarity at which two SFace embeddings are treated as the same
 * person. SFace's published LFW operating point is 0.363; a selfie and a
 * profile photo are further apart than two gallery portraits, so the threshold
 * is raised a little to keep a stranger's face out while leaving room for a
 * genuine pair. Measured on 9 public-domain portraits across 4 identities
 * (tools/face-pipeline): same-person pairs scored 0.56-0.94, different-person
 * pairs 0.16-0.31.
 */
export const FACE_MATCH_COSINE_THRESHOLD = 0.4;
/** Below this mean brightness (0-255) the selfie is treated as too dark. */
export const MIN_BRIGHTNESS = 45;
/** The longest edge of the frame handed to the detector. */
const ANALYSIS_SIDE = 640;

export type FaceCheckFailure =
  | 'model-unavailable'
  | 'no-face'
  | 'multiple-faces'
  | 'face-too-small'
  | 'too-dark'
  | 'photo-unavailable'
  | 'not-enrolled';

export class FaceCheckError extends Error {
  constructor(public readonly code: FaceCheckFailure, message: string) {
    super(message);
    this.name = 'FaceCheckError';
  }
}

export interface FaceCheckResult {
  matched: boolean;
  similarity: number;
  threshold: number;
}

let detector: InferenceSession | null = null;
let recognizer: InferenceSession | null = null;
let loading: Promise<void> | null = null;

/**
 * Both models are Apache-2.0/MIT, and the licences have to travel with the
 * binaries. Requiring the files here is what makes Metro bundle them into the
 * app alongside the models they cover.
 */
export const FACE_MODEL_LICENCES = [
  require('../../assets/models/LICENSE-yunet.txt'),
  require('../../assets/models/LICENSE-sface.txt'),
];

async function loadModel(moduleId: number): Promise<ArrayBuffer> {
  const asset = Asset.fromModule(moduleId);
  if (!asset.localUri) await asset.downloadAsync();
  const uri = asset.localUri ?? asset.uri;
  const response = await fetch(uri);
  if (!response.ok) throw new FaceCheckError('model-unavailable', 'The face check could not start.');
  return response.arrayBuffer();
}

/** Loads both models once per app session. */
export async function loadFaceModels(): Promise<void> {
  if (detector && recognizer) return;
  if (loading) return loading;
  loading = (async () => {
    try {
      const [detectorBuffer, recognizerBuffer] = await Promise.all([
        loadModel(require('../../assets/models/face_detection_yunet_2023mar.onnx')),
        loadModel(require('../../assets/models/face_recognition_sface_2021dec_int8.onnx')),
      ]);
      detector = await InferenceSession.create(detectorBuffer);
      recognizer = await InferenceSession.create(recognizerBuffer);
    } catch (error) {
      detector = null;
      recognizer = null;
      throw error instanceof FaceCheckError
        ? error
        : new FaceCheckError('model-unavailable', 'The face check could not start on this device.');
    } finally {
      loading = null;
    }
  })();
  return loading;
}

const base64ToBytes = (base64: string): Uint8Array => {
  const binary = typeof atob === 'function' ? atob(base64) : '';
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

/**
 * Reads an image into RGB pixels. The frame is first re-encoded to a bounded
 * JPEG by the native image pipeline, so decoding stays inside a few megabytes
 * even for a 12-megapixel camera photo.
 */
export async function readImage(uri: string): Promise<RgbImage> {
  let encoded: string;
  try {
    const original = await ImageManipulator.manipulate(uri).renderAsync();
    const longest = Math.max(original.width, original.height);
    const scale = longest > ANALYSIS_SIDE ? ANALYSIS_SIDE / longest : 1;
    const context = ImageManipulator.manipulate(original);
    if (scale < 1) {
      context.resize({ width: Math.round(original.width * scale), height: Math.round(original.height * scale) });
    }
    const rendered = await context.renderAsync();
    const saved = await rendered.saveAsync({ compress: 0.9, format: SaveFormat.JPEG, base64: true });
    encoded = saved.base64 ?? '';
  } catch {
    throw new FaceCheckError('photo-unavailable', 'That image could not be read. Try another photo.');
  }
  if (!encoded) throw new FaceCheckError('photo-unavailable', 'That image could not be read. Try another photo.');
  const decoded = jpeg.decode(base64ToBytes(encoded), { useTArray: true, formatAsRGBA: true });
  const rgb = new Uint8Array(decoded.width * decoded.height * 3);
  for (let i = 0; i < decoded.width * decoded.height; i += 1) {
    rgb[i * 3] = decoded.data[i * 4];
    rgb[i * 3 + 1] = decoded.data[i * 4 + 1];
    rgb[i * 3 + 2] = decoded.data[i * 4 + 2];
  }
  return { data: rgb, width: decoded.width, height: decoded.height };
}

/** Finds every face in an image, largest first. */
export async function detectFaces(image: RgbImage): Promise<FaceBox[]> {
  await loadFaceModels();
  const { data, scale, offsetX, offsetY } = letterbox(image, DETECT_SIZE);
  const input = new Tensor('float32', toDetectionTensor(data, DETECT_SIZE), [1, 3, DETECT_SIZE, DETECT_SIZE]);
  const output = await detector!.run({ input });
  const raw = decodeDetections(output as unknown as Record<string, { data: Float32Array }>, DETECT_SIZE);
  return suppressOverlaps(unletterbox(raw, scale, offsetX, offsetY))
    .sort((a, b) => b.width * b.height - a.width * a.height);
}

const meanBrightness = (aligned: Uint8Array): number => {
  let sum = 0;
  const pixels = aligned.length / 3;
  for (let i = 0; i < pixels; i += 1) {
    sum += 0.299 * aligned[i * 3] + 0.587 * aligned[i * 3 + 1] + 0.114 * aligned[i * 3 + 2];
  }
  return sum / pixels;
};

/**
 * Produces the 128-value embedding for the single face in an image, or throws
 * a FaceCheckError that says why it could not.
 */
export async function embedSingleFace(uri: string): Promise<Float32Array> {
  const image = await readImage(uri);
  const faces = await detectFaces(image);
  if (faces.length === 0) {
    throw new FaceCheckError('no-face', 'No face found. Face the camera in good light and try again.');
  }
  if (faces.length > 1) {
    throw new FaceCheckError('multiple-faces', 'More than one face is in frame. Take the selfie alone.');
  }
  const face = faces[0];
  if (Math.min(face.width, face.height) < Math.min(image.width, image.height) * MIN_FACE_FRACTION) {
    throw new FaceCheckError('face-too-small', 'Move a little closer so your whole face fills the frame.');
  }
  const aligned = alignFace(image, face.landmarks);
  if (meanBrightness(aligned) < MIN_BRIGHTNESS) {
    throw new FaceCheckError('too-dark', 'It is too dark to check your face. Find better light and try again.');
  }
  const input = new Tensor('float32', toEmbeddingTensor(aligned), [1, 3, EMBED_SIZE, EMBED_SIZE]);
  const output = await recognizer!.run({ data: input });
  const values = (output as unknown as Record<string, { data: Float32Array }>).fc1?.data;
  if (!values || values.length !== 128) {
    throw new FaceCheckError('model-unavailable', 'The face check could not finish. Try again.');
  }
  return normalizeVector(values);
}

async function fetchProfilePhoto(photoRef: string): Promise<string> {
  const absolute = photoRef.startsWith('http') ? photoRef : manageablePhotoUrl(photoRef);
  if (!absolute) throw new FaceCheckError('photo-unavailable', 'Add a profile photo first.');
  const token = await getAccessToken();
  const response = await fetch(absolute, {
    headers: token && !photoRef.startsWith('http') ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (!response.ok) throw new FaceCheckError('photo-unavailable', 'Your profile photo could not be loaded.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const base64 = typeof btoa === 'function' ? btoa(binary) : '';
  return `data:image/jpeg;base64,${base64}`;
}

/**
 * Builds (or reuses) the reference embedding from the current main profile
 * photo. The embedding never leaves the device, and only the embedding is
 * stored, never the photo itself.
 */
export async function ensureReference(photoRef: string): Promise<FaceReference> {
  if (!photoRef) throw new FaceCheckError('not-enrolled', 'Add a profile photo before turning on the face check.');
  const existing = await readReference();
  if (existing && existing.photoRef === photoRef) return existing;
  const dataUri = await fetchProfilePhoto(photoRef);
  const vector = await embedSingleFace(dataUri);
  const reference: FaceReference = { photoRef, vector, createdAt: new Date().toISOString() };
  await writeReference(reference);
  return reference;
}

/** Compares a fresh selfie with the enrolled reference. */
export async function verifySelfie(selfieUri: string): Promise<FaceCheckResult> {
  const reference = await readReference();
  if (!reference) throw new FaceCheckError('not-enrolled', 'Add a profile photo before turning on the face check.');
  const candidate = await embedSingleFace(selfieUri);
  const similarity = cosineSimilarity(reference.vector, candidate);
  return { matched: similarity >= FACE_MATCH_COSINE_THRESHOLD, similarity, threshold: FACE_MATCH_COSINE_THRESHOLD };
}

/** Turns any thrown value into a message that is safe to show on screen. */
export function describeFaceError(error: unknown): string {
  if (error instanceof FaceCheckError) return error.message;
  return 'The face check could not finish. Try again.';
}

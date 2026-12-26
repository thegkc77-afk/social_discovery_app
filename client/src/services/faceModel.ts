/**
 * On-device face pipeline: detection (YuNet) then recognition (SFace), both
 * ONNX models running locally through onnxruntime-react-native.
 *
 * Every step here is a plain numeric transform so it can be unit tested
 * outside the app; the model sessions and image decoding live in
 * faceVerification.ts.
 */

export const DETECT_SIZE = 640;
export const EMBED_SIZE = 112;
/** Minimum detector confidence before a box is considered a face. */
export const MIN_DETECTION_SCORE = 0.6;
/** Smallest accepted face, as a fraction of the analysed image's short edge. */
export const MIN_FACE_FRACTION = 0.12;

/**
 * Canonical 5-point layout (ArcFace/SFace template) that every crop is warped
 * onto: left eye, right eye, nose, left mouth corner, right mouth corner.
 */
export const FACE_TEMPLATE: ReadonlyArray<readonly [number, number]> = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

export type Point = readonly [number, number];

export interface FaceBox {
  score: number;
  x: number;
  y: number;
  width: number;
  height: number;
  landmarks: Point[];
}

export interface RgbImage {
  data: Uint8Array;
  width: number;
  height: number;
}

/** Scales an image into a square canvas, keeping its aspect ratio. */
export function letterbox(image: RgbImage, size: number) {
  const scale = Math.min(size / image.width, size / image.height);
  const scaledWidth = Math.max(1, Math.round(image.width * scale));
  const scaledHeight = Math.max(1, Math.round(image.height * scale));
  const offsetX = Math.floor((size - scaledWidth) / 2);
  const offsetY = Math.floor((size - scaledHeight) / 2);
  const out = new Uint8Array(size * size * 3);
  for (let y = 0; y < scaledHeight; y += 1) {
    const sourceY = Math.min(image.height - 1, Math.floor(y / scale));
    for (let x = 0; x < scaledWidth; x += 1) {
      const sourceX = Math.min(image.width - 1, Math.floor(x / scale));
      const from = (sourceY * image.width + sourceX) * 3;
      const to = ((y + offsetY) * size + (x + offsetX)) * 3;
      out[to] = image.data[from];
      out[to + 1] = image.data[from + 1];
      out[to + 2] = image.data[from + 2];
    }
  }
  return { data: out, scale, offsetX, offsetY };
}

/** YuNet expects BGR float32 pixels in 0..255, NCHW. */
export function toDetectionTensor(rgb: Uint8Array, size: number): Float32Array {
  const plane = size * size;
  const out = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i += 1) {
    out[i] = rgb[i * 3 + 2];
    out[plane + i] = rgb[i * 3 + 1];
    out[2 * plane + i] = rgb[i * 3];
  }
  return out;
}

const asUnit = (value: number) => (value >= 0 && value <= 1 ? value : 1 / (1 + Math.exp(-value)));

/** Decodes YuNet's raw grid outputs into boxes with five landmarks each. */
export function decodeDetections(outputs: Record<string, { data: Float32Array }>, size: number): FaceBox[] {
  const faces: FaceBox[] = [];
  for (const stride of [8, 16, 32]) {
    const cols = Math.floor(size / stride);
    const rows = cols;
    const cls = outputs[`cls_${stride}`]?.data;
    const obj = outputs[`obj_${stride}`]?.data;
    const bbox = outputs[`bbox_${stride}`]?.data;
    const kps = outputs[`kps_${stride}`]?.data;
    if (!cls || !obj || !bbox || !kps) continue;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const index = row * cols + col;
        const score = Math.sqrt(asUnit(cls[index]) * asUnit(obj[index]));
        if (score < MIN_DETECTION_SCORE) continue;
        const box = index * 4;
        const centerX = (col + bbox[box]) * stride;
        const centerY = (row + bbox[box + 1]) * stride;
        const width = Math.exp(bbox[box + 2]) * stride;
        const height = Math.exp(bbox[box + 3]) * stride;
        const landmarks: Point[] = [];
        for (let k = 0; k < 5; k += 1) {
          landmarks.push([(col + kps[index * 10 + k * 2]) * stride, (row + kps[index * 10 + k * 2 + 1]) * stride]);
        }
        faces.push({ score, x: centerX - width / 2, y: centerY - height / 2, width, height, landmarks });
      }
    }
  }
  return faces;
}

function intersectionOverUnion(a: FaceBox, b: FaceBox): number {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  const overlap = Math.max(0, right - left) * Math.max(0, bottom - top);
  return overlap / (a.width * a.height + b.width * b.height - overlap);
}

export function suppressOverlaps(faces: FaceBox[], threshold = 0.3): FaceBox[] {
  const sorted = [...faces].sort((a, b) => b.score - a.score);
  const kept: FaceBox[] = [];
  for (const face of sorted) {
    if (kept.every((other) => intersectionOverUnion(other, face) <= threshold)) kept.push(face);
  }
  return kept;
}

/** Maps detections from the letterboxed canvas back onto the original image. */
export function unletterbox(faces: FaceBox[], scale: number, offsetX: number, offsetY: number): FaceBox[] {
  return faces.map((face) => ({
    ...face,
    x: (face.x - offsetX) / scale,
    y: (face.y - offsetY) / scale,
    width: face.width / scale,
    height: face.height / scale,
    landmarks: face.landmarks.map(([x, y]) => [(x - offsetX) / scale, (y - offsetY) / scale] as Point),
  }));
}

/**
 * Least-squares similarity transform (uniform scale, rotation, translation)
 * mapping `source` onto `target`, the alignment SFace expects.
 */
export function similarityTransform(source: ReadonlyArray<Point>, target: ReadonlyArray<Point>) {
  const n = source.length;
  const mean = (points: ReadonlyArray<Point>) => {
    let x = 0;
    let y = 0;
    for (const point of points) {
      x += point[0] / n;
      y += point[1] / n;
    }
    return [x, y] as Point;
  };
  const sourceMean = mean(source);
  const targetMean = mean(target);
  let dot = 0;
  let cross = 0;
  let variance = 0;
  for (let i = 0; i < n; i += 1) {
    const px = source[i][0] - sourceMean[0];
    const py = source[i][1] - sourceMean[1];
    const qx = target[i][0] - targetMean[0];
    const qy = target[i][1] - targetMean[1];
    dot += px * qx + py * qy;
    cross += px * qy - py * qx;
    variance += px * px + py * py;
  }
  const magnitude = Math.hypot(dot, cross) || 1;
  const cos = dot / magnitude;
  const sin = cross / magnitude;
  const scale = magnitude / (variance || 1);
  const rotation = [[cos, -sin], [sin, cos]];
  const translation: Point = [
    targetMean[0] - scale * (rotation[0][0] * sourceMean[0] + rotation[0][1] * sourceMean[1]),
    targetMean[1] - scale * (rotation[1][0] * sourceMean[0] + rotation[1][1] * sourceMean[1]),
  ];
  return { rotation, scale, translation };
}

function sampleBilinear(image: RgbImage, x: number, y: number, channel: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const at = (xx: number, yy: number) => {
    const clampedX = Math.min(image.width - 1, Math.max(0, xx));
    const clampedY = Math.min(image.height - 1, Math.max(0, yy));
    return image.data[(clampedY * image.width + clampedX) * 3 + channel];
  };
  const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx;
  const bottom = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx;
  return top * (1 - fy) + bottom * fy;
}

/** Warps a face onto the canonical 112x112 template using its landmarks. */
export function alignFace(image: RgbImage, landmarks: ReadonlyArray<Point>): Uint8Array {
  const { rotation, scale, translation } = similarityTransform(landmarks, FACE_TEMPLATE);
  const determinant = rotation[0][0] * rotation[1][1] - rotation[0][1] * rotation[1][0] || 1;
  const inverse = [
    [rotation[1][1] / determinant, -rotation[0][1] / determinant],
    [-rotation[1][0] / determinant, rotation[0][0] / determinant],
  ];
  const out = new Uint8Array(EMBED_SIZE * EMBED_SIZE * 3);
  for (let y = 0; y < EMBED_SIZE; y += 1) {
    for (let x = 0; x < EMBED_SIZE; x += 1) {
      const dx = x + 0.5 - translation[0];
      const dy = y + 0.5 - translation[1];
      const sourceX = (inverse[0][0] * dx + inverse[0][1] * dy) / scale - 0.5;
      const sourceY = (inverse[1][0] * dx + inverse[1][1] * dy) / scale - 0.5;
      const offset = (y * EMBED_SIZE + x) * 3;
      for (let channel = 0; channel < 3; channel += 1) {
        out[offset + channel] = Math.round(sampleBilinear(image, sourceX, sourceY, channel));
      }
    }
  }
  return out;
}

/**
 * SFace takes raw RGB bytes in 0..255 (NCHW). This export is not the
 * mean-centred blob OpenCV's wrapper builds; feeding normalised values here
 * collapses the embedding and every face looks alike, which is why the raw
 * scale is pinned by the reference run in tools/face-pipeline.
 */
export function toEmbeddingTensor(alignedRgb: Uint8Array): Float32Array {
  const plane = EMBED_SIZE * EMBED_SIZE;
  const out = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i += 1) {
    out[i] = alignedRgb[i * 3];
    out[plane + i] = alignedRgb[i * 3 + 1];
    out[2 * plane + i] = alignedRgb[i * 3 + 2];
  }
  return out;
}

export function normalizeVector(vector: Float32Array | number[]): Float32Array {
  let sum = 0;
  for (const value of vector) sum += value * value;
  const norm = Math.sqrt(sum) || 1;
  return Float32Array.from(vector, (value) => value / norm);
}

/** Cosine similarity of two L2-normalised embeddings, in -1..1. */
export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) dot += a[i] * b[i];
  return dot;
}

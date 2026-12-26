// Reference run of the app's own face pipeline in Node.
//   npm install onnxruntime-node sharp
//   node --experimental-strip-types tools/face-pipeline/run.mjs img/a.jpg img/b.jpg
import * as ort from 'onnxruntime-node';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  DETECT_SIZE,
  EMBED_SIZE,
  alignFace,
  cosineSimilarity,
  decodeDetections,
  letterbox,
  normalizeVector,
  suppressOverlaps,
  toDetectionTensor,
  toEmbeddingTensor,
  unletterbox,
} from '../../client/src/services/faceModel.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const models = path.join(root, 'client/assets/models');

const detector = await ort.InferenceSession.create(path.join(models, 'face_detection_yunet_2023mar.onnx'));
const recognizer = await ort.InferenceSession.create(path.join(models, 'face_recognition_sface_2021dec_int8.onnx'));

async function embed(file) {
  const { data, info } = await sharp(file)
    .rotate()
    .resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const image = { data: new Uint8Array(data), width: info.width, height: info.height };
  const box = letterbox(image, DETECT_SIZE);
  const detections = await detector.run({
    input: new ort.Tensor('float32', toDetectionTensor(box.data, DETECT_SIZE), [1, 3, DETECT_SIZE, DETECT_SIZE]),
  });
  const faces = suppressOverlaps(decodeDetections(detections, DETECT_SIZE));
  const mapped = unletterbox(faces, box.scale, box.offsetX, box.offsetY).sort((a, b) => b.width * b.height - a.width * a.height);
  if (!mapped.length) return { file, faces: 0, vector: null };
  const aligned = alignFace(image, mapped[0].landmarks);
  const output = await recognizer.run({
    data: new ort.Tensor('float32', toEmbeddingTensor(aligned), [1, 3, EMBED_SIZE, EMBED_SIZE]),
  });
  return { file, faces: mapped.length, vector: normalizeVector(output.fc1.data) };
}

const results = [];
for (const file of process.argv.slice(2)) {
  const result = await embed(file);
  console.log(path.basename(file), 'faces:', result.faces);
  if (result.vector) results.push(result);
}

for (let i = 0; i < results.length; i += 1) {
  for (let j = i + 1; j < results.length; j += 1) {
    const score = cosineSimilarity(results[i].vector, results[j].vector);
    console.log(score.toFixed(4), path.basename(results[i].file), path.basename(results[j].file));
  }
}

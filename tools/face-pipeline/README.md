# Face pipeline reference run

The app matches faces on the device with two ONNX models from
[OpenCV Zoo](https://github.com/opencv/opencv_zoo):

| Model | File | Licence | Size |
| --- | --- | --- | --- |
| Face detection | `face_detection_yunet_2023mar.onnx` | MIT | 232 KB |
| Face recognition | `face_recognition_sface_2021dec_int8.onnx` | Apache-2.0 | 9.9 MB |

Both live in `client/assets/models/` with their licence files.

`client/src/services/faceModel.ts` holds the math (letterboxing, YuNet output
decoding, NMS, 5-point alignment, embedding tensor, cosine similarity). This
script runs that exact module against the same models in Node, so the pipeline
can be checked without a phone.

## Run

```bash
npm install onnxruntime-node sharp
node --experimental-strip-types tools/face-pipeline/run.mjs <image> [<image> ...]
```

It prints, for every pair of images, the cosine similarity between their face
embeddings. Same person scores above the 0.4 threshold in
`client/src/services/faceVerification.ts`; different people score below it.

## Calibration (2026-12-26)

Nine public-domain and CC-licensed portraits across four identities:

- same person: 0.56, 0.82, 0.82, 0.96
- different people: -0.05 to 0.33

The threshold is 0.40, which sits in that gap. SFace's published LFW operating
point is 0.363; it is raised slightly because a selfie and a profile photo vary
more than two gallery portraits.

Two notes for anyone changing this code:

- SFace's exported ONNX model wants raw RGB bytes in 0..255. Mean-centring the
  input like OpenCV's wrapper does collapses the embedding: unrelated faces then
  score above 0.85 and the check becomes meaningless.
- YuNet expects BGR float32 in 0..255 on a 640x640 canvas; the model's grids are
  at strides 8/16/32 and the boxes are decoded from `cls`/`obj`/`bbox`/`kps`.

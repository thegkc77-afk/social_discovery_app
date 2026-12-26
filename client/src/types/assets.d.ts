declare module '*.onnx' {
  const asset: number;
  export default asset;
}

declare module 'jpeg-js' {
  export interface DecodeOptions {
    useTArray?: boolean;
    formatAsRGBA?: boolean;
    tolerantDecoding?: boolean;
    maxResolutionInMP?: number;
    maxMemoryUsageInMB?: number;
  }
  export interface DecodedImage {
    width: number;
    height: number;
    data: Uint8Array;
  }
  export function decode(data: Uint8Array, options?: DecodeOptions): DecodedImage;
  export function encode(image: { data: Uint8Array; width: number; height: number }, quality?: number): DecodedImage;
}

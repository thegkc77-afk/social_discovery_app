import React from 'react';
import {
  Platform,
  StyleSheet,
  Text as RNText,
  TextInput as RNTextInput,
  TextProps,
  TextInputProps,
  TextStyle,
} from 'react-native';

/**
 * Fonts are bundled with the app and loaded once in app/_layout.tsx through
 * expo-font, so nothing is fetched at runtime.
 *
 * Two families, per the approved design: Playfair Display (700/800) for the
 * wordmark, screen titles and section headings, and Manrope (400-800) for body
 * copy, labels, buttons, chips and small text. Both are OFL; the licences sit
 * next to the files.
 */
export const FONT_FILES = {
  'Manrope-Regular': require('../../../assets/fonts/Manrope-Regular.ttf'),
  'Manrope-Medium': require('../../../assets/fonts/Manrope-Medium.ttf'),
  'Manrope-SemiBold': require('../../../assets/fonts/Manrope-SemiBold.ttf'),
  'Manrope-Bold': require('../../../assets/fonts/Manrope-Bold.ttf'),
  'Manrope-ExtraBold': require('../../../assets/fonts/Manrope-ExtraBold.ttf'),
  'PlayfairDisplay-Bold': require('../../../assets/fonts/PlayfairDisplay-Bold.ttf'),
  'PlayfairDisplay-ExtraBold': require('../../../assets/fonts/PlayfairDisplay-ExtraBold.ttf'),
};

// Sizes are authored for these fonts, so they are used as written. Manrope has
// a larger x-height than the previous face, which is why there is no scale-up.
const FONT_SCALE = 1;

const MANROPE = /^Manrope-/;
const PLAYFAIR = /^PlayfairDisplay-/;

/** A style opts into the display face by asking for fontFamily: 'Playfair'. */
export const DISPLAY_FONT = 'Playfair';

function manropeFor(weight: number): string {
  if (weight >= 800) return 'Manrope-ExtraBold';
  if (weight >= 700) return 'Manrope-Bold';
  if (weight >= 600) return 'Manrope-SemiBold';
  if (weight >= 500) return 'Manrope-Medium';
  return 'Manrope-Regular';
}

function playfairFor(weight: number): string {
  return weight >= 800 ? 'PlayfairDisplay-ExtraBold' : 'PlayfairDisplay-Bold';
}

function withFont(style: any): TextStyle {
  const flat = (StyleSheet.flatten(style) || {}) as TextStyle;
  // Already resolved, or a face this helper does not own.
  if (typeof flat.fontFamily === 'string' && (MANROPE.test(flat.fontFamily) || PLAYFAIR.test(flat.fontFamily))) return flat;

  const rawWeight = String(flat.fontWeight ?? '400');
  const weight = rawWeight === 'bold' ? 700 : rawWeight === 'normal' ? 400 : parseInt(rawWeight, 10) || 400;
  const wantsDisplay = typeof flat.fontFamily === 'string' && flat.fontFamily.toLowerCase().startsWith('playfair');

  const next: TextStyle = { ...flat, fontFamily: wantsDisplay ? playfairFor(weight) : manropeFor(weight) };
  // Drop weight/style instead of setting 'normal': on Android an explicit
  // fontWeight next to a custom fontFamily can trigger synthetic (faux) bold,
  // which renders as smudged, double-outlined text.
  delete next.fontWeight;
  delete next.fontStyle;
  // Android pads text vertically, which clips button labels; keep sizes whole
  // so glyphs do not blur from fractional rendering.
  if (Platform.OS === 'android') next.includeFontPadding = false;
  if (typeof flat.fontSize === 'number') next.fontSize = Math.round(flat.fontSize * FONT_SCALE);
  if (typeof flat.lineHeight === 'number') next.lineHeight = Math.round(flat.lineHeight * FONT_SCALE);
  return next;
}

export const Text = React.forwardRef<RNText, TextProps>(function Text({ style, ...rest }, ref) {
  return <RNText ref={ref} {...rest} style={withFont(style)} />;
});

export const TextInput = React.forwardRef<RNTextInput, TextInputProps>(function TextInput({ style, ...rest }, ref) {
  const f: any = withFont(style);
  if (Platform.OS === 'web') f.outlineStyle = 'none';
  return <RNTextInput ref={ref} {...rest} style={f} />;
});
export type TextInput = RNTextInput;

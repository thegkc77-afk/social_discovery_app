import React from 'react';
import { Text, type StyleProp, type TextProps, type TextStyle } from 'react-native';

/**
 * Emoji are drawn by the platform's own colour emoji font. The app renders its
 * copy in Manrope, a bundled face that carries no emoji glyphs, and Android
 * does not reliably fall back to the emoji font when a custom typeface is set,
 * so an emoji inside Manrope text came out as a box, a blank or a clipped
 * shape. Every emoji run is therefore rendered in a nested Text that asks for
 * the system font, while the words around it keep the app's face.
 *
 * The line is also given back its font padding and a line height tall enough
 * for the emoji, which is taller than the letters: a tight line height was
 * cutting the top and bottom off emoji even when the glyph was found.
 */

// One pictograph, plus whatever may be glued to it: a variation selector, a
// zero-width-joiner continuation (family, profession, heart-on-fire), a skin
// tone modifier, a tag sequence, or a keycap. Regional indicators (flags) come
// in pairs.
const EMOJI_SEQUENCE =
  /(\p{Extended_Pictographic}(?:\uFE0F|\uFE0E|\u200D\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}]|[\u{E0020}-\u{E007F}]|[0-9#*]\uFE0F?\u20E3)*|\p{Regional_Indicator}{2})/gu;

export type EmojiPart = { value: string; emoji: boolean };

export function splitEmoji(input: string): EmojiPart[] {
  if (!input) return [];
  const parts: EmojiPart[] = [];
  let last = 0;
  for (const match of input.matchAll(EMOJI_SEQUENCE)) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ value: input.slice(last, index), emoji: false });
    parts.push({ value: match[0], emoji: true });
    last = index + match[0].length;
  }
  if (last < input.length) parts.push({ value: input.slice(last), emoji: false });
  return parts;
}

export function hasEmoji(input: string): boolean {
  return splitEmoji(input).some((part) => part.emoji);
}

/** Line height that fits an emoji, for a given font size. */
export function emojiLineHeight(fontSize: number): number {
  return Math.round(fontSize * 1.5);
}

export default function EmojiText({
  children,
  style,
  ...rest
}: Omit<TextProps, 'style' | 'children'> & { children: string; style?: StyleProp<TextStyle> }) {
  const text = typeof children === 'string' ? children : String(children ?? '');
  const parts = splitEmoji(text);
  const withEmoji = parts.some((part) => part.emoji);
  if (!withEmoji) {
    return <Text {...rest} style={style}>{text}</Text>;
  }
  return (
    <Text {...rest} style={[style, { includeFontPadding: true }]}>
      {parts.map((part, index) =>
        part.emoji ? (
          <Text key={index} style={{ fontFamily: 'System', includeFontPadding: true }}>{part.value}</Text>
        ) : (
          part.value
        )
      )}
    </Text>
  );
}

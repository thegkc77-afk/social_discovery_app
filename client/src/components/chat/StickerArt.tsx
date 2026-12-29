import React from 'react';
import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';

/**
 * The bundled sticker set, drawn here rather than licensed from anyone: simple
 * shapes in the app's own palette, so there is no attribution to carry and no
 * third-party artwork in the build. Each sticker is a square drawing that the
 * chat renders large and without a bubble.
 */
export type StickerId =
  | 'heart-sparkle'
  | 'love-eyes'
  | 'star-burst'
  | 'party'
  | 'sleepy-moon'
  | 'flower'
  | 'flame'
  | 'coffee'
  | 'rainbow'
  | 'cheers';

export const STICKERS: { id: StickerId; label: string }[] = [
  { id: 'heart-sparkle', label: 'Love' },
  { id: 'love-eyes', label: 'Heart eyes' },
  { id: 'star-burst', label: 'Star' },
  { id: 'party', label: 'Party' },
  { id: 'sleepy-moon', label: 'Good night' },
  { id: 'flower', label: 'Flower' },
  { id: 'flame', label: 'Fire' },
  { id: 'coffee', label: 'Coffee' },
  { id: 'rainbow', label: 'Rainbow' },
  { id: 'cheers', label: 'Cheers' },
];

export function isStickerId(value: unknown): value is StickerId {
  return typeof value === 'string' && STICKERS.some((sticker) => sticker.id === value);
}

export default function StickerArt({ id, size = 120 }: { id: string; size?: number }) {
  const body = (() => {
    switch (id) {
      case 'heart-sparkle':
        return (
          <G>
            <Path
              d="M50 82 C18 62 14 40 26 30 C36 22 46 26 50 34 C54 26 64 22 74 30 C86 40 82 62 50 82 Z"
              fill="#E8407F"
            />
            <Path d="M30 24 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3 z" fill="#FFC24B" />
            <Path d="M74 52 l2 6 6 2 -6 2 -2 6 -2 -6 -6 -2 6 -2 z" fill="#FFC24B" />
          </G>
        );
      case 'love-eyes':
        return (
          <G>
            <Circle cx="50" cy="50" r="34" fill="#FFD34E" />
            <Path d="M36 44 c-6 -8 -16 -3 -16 4 c0 8 16 15 16 15 c0 0 16 -7 16 -15 c0 -7 -10 -12 -16 -4 z" fill="#E8407F" />
            <Path d="M64 44 c-6 -8 -16 -3 -16 4 c0 8 16 15 16 15 c0 0 16 -7 16 -15 c0 -7 -10 -12 -16 -4 z" fill="#E8407F" />
            <Path d="M38 66 q12 10 24 0" stroke="#5A3B22" strokeWidth="4" strokeLinecap="round" fill="none" />
          </G>
        );
      case 'star-burst':
        return (
          <G>
            <Path d="M50 12 l8 26 26 8 -26 8 -8 26 -8 -26 -26 -8 26 -8 z" fill="#FFC24B" />
            <Circle cx="50" cy="46" r="7" fill="#FFF3D6" />
          </G>
        );
      case 'party':
        // A popper, not a triangle: a cone at the bottom left with streamers
        // and confetti flying out of its mouth, so the shape says celebrate.
        return (
          <G>
            <Path d="M14 90 L26 56 L54 76 Z" fill="#E8407F" />
            <Ellipse cx="40" cy="66" rx="16" ry="7" fill="#FFC24B" transform="rotate(-32 40 66)" />
            <Path d="M46 56 C58 42 68 46 76 32" stroke="#5BC8C0" strokeWidth="4" strokeLinecap="round" fill="none" />
            <Path d="M52 66 C66 58 74 62 86 50" stroke="#FFC24B" strokeWidth="4" strokeLinecap="round" fill="none" />
            <Path d="M42 58 C50 34 62 34 70 20" stroke="#8B7BB8" strokeWidth="4" strokeLinecap="round" fill="none" />
            <Circle cx="80" cy="24" r="4" fill="#E8407F" />
            <Circle cx="88" cy="66" r="3.5" fill="#5BC8C0" />
            <Circle cx="64" cy="14" r="3" fill="#FFC24B" />
            <Circle cx="30" cy="38" r="3" fill="#E8407F" />
          </G>
        );
      case 'sleepy-moon':
        return (
          <G>
            <Path d="M62 20 a34 34 0 1 0 0 60 a28 28 0 1 1 0 -60 z" fill="#FFD34E" />
            <Path d="M70 34 h14 M70 44 h10 M70 54 h14" stroke="#8B7BB8" strokeWidth="4" strokeLinecap="round" />
          </G>
        );
      case 'flower':
        return (
          <G>
            {[0, 72, 144, 216, 288].map((angle) => (
              <Ellipse key={angle} cx="50" cy="30" rx="11" ry="18" fill="#F49AC1" transform={`rotate(${angle} 50 50)`} />
            ))}
            <Circle cx="50" cy="50" r="12" fill="#FFC24B" />
          </G>
        );
      case 'flame':
        return (
          <G>
            <Path d="M50 14 c14 18 24 24 24 40 a24 24 0 0 1 -48 0 c0 -10 6 -16 10 -24 c4 8 10 10 14 6 c-2 -8 -2 -14 0 -22 z" fill="#F2632F" />
            <Path d="M50 46 c7 9 11 12 11 19 a11 11 0 0 1 -22 0 c0 -6 5 -9 11 -19 z" fill="#FFC24B" />
          </G>
        );
      case 'coffee':
        return (
          <G>
            <Path d="M26 42 h42 v22 a16 16 0 0 1 -16 16 h-10 a16 16 0 0 1 -16 -16 z" fill="#FFFFFF" stroke="#C9A27B" strokeWidth="4" />
            <Path d="M68 48 h8 a8 8 0 0 1 0 16 h-8" fill="none" stroke="#C9A27B" strokeWidth="4" />
            <Path d="M40 22 c0 6 6 6 6 12 M54 22 c0 6 6 6 6 12" stroke="#B9AFA8" strokeWidth="3.5" strokeLinecap="round" fill="none" />
            <Rect x="20" y="82" width="58" height="6" rx="3" fill="#E8DFD8" />
          </G>
        );
      case 'rainbow':
        return (
          <G>
            {[
              ['#E8407F', 34],
              ['#FFC24B', 27],
              ['#5BC8C0', 20],
              ['#8B7BB8', 13],
            ].map(([colour, r]) => (
              <Path
                key={colour as string}
                d={`M${50 - (r as number)} 68 a${r} ${r} 0 0 1 ${(r as number) * 2} 0`}
                stroke={colour as string}
                strokeWidth="7"
                fill="none"
                strokeLinecap="round"
              />
            ))}
          </G>
        );
      case 'cheers':
        // Two glasses tilted into each other, with the sparkle at the clink.
        return (
          <G>
            <G transform="rotate(-16 28 54)">
              <Path d="M12 34 h30 l-6 26 h-18 z" fill="#FFC24B" />
              <Rect x="24" y="60" width="5" height="14" fill="#FFC24B" />
              <Rect x="16" y="74" width="21" height="5" rx="2.5" fill="#FFC24B" />
            </G>
            <G transform="rotate(16 72 54)">
              <Path d="M58 34 h30 l-6 26 h-18 z" fill="#E8407F" />
              <Rect x="71" y="60" width="5" height="14" fill="#E8407F" />
              <Rect x="63" y="74" width="21" height="5" rx="2.5" fill="#E8407F" />
            </G>
            <Path d="M50 6 l3 10 10 3 -10 3 -3 10 -3 -10 -10 -3 10 -3 z" fill="#5BC8C0" />
            <Circle cx="30" cy="14" r="3" fill="#E8407F" />
            <Circle cx="70" cy="14" r="3" fill="#FFC24B" />
          </G>
        );
      default:
        return <Circle cx="50" cy="50" r="30" fill="#EFE5E9" />;
    }
  })();

  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessibilityLabel={`Sticker ${id}`}>
      {body}
    </Svg>
  );
}

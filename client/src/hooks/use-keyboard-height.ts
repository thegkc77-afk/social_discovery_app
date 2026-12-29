import { useEffect, useState } from 'react';
import { Dimensions, Keyboard, Platform } from 'react-native';

/**
 * Height of the software keyboard in dp, 0 while it is closed.
 *
 * Android builds run edge-to-edge (Expo SDK 54 and later), so the window no
 * longer shrinks when the keyboard opens: anything anchored to the bottom of
 * the screen stays where it is and ends up behind the keyboard. Padding by the
 * height the keyboard covers is what keeps a bottom-anchored composer or sheet
 * above it.
 *
 * That height is not the one React Native reports. On Android the event carries
 * `imeInsets.bottom - systemBars.bottom` (ReactRootView.checkForKeyboardEvents),
 * so it is one navigation-bar inset short of the area the keyboard actually
 * covers on a window that runs to the bottom of the screen. Padding by it left
 * the composer behind the keyboard by exactly the navigation bar: a visible
 * strip of the input hidden under the keyboard, which is the overlap that kept
 * coming back. The keyboard's top edge is `screenY` (the visible display frame),
 * so the covered height is measured from the window bottom to that edge, which
 * is also how React Native's own KeyboardAvoidingView measures it.
 *
 * The show event is not always enough on its own: on a cold screen it can fire
 * before the layout settles and report a height of 0, which left the composer
 * under the keyboard until the next open. After every show the height is
 * re-read a few times so the composer lands above the keyboard the first time.
 */
const RECHECK_DELAYS_MS = [80, 200, 450];

// A navigation bar is never thicker than this. Anything larger coming out of the
// subtraction below is a split-screen or rotation artefact, not a bar inset.
const MAX_BAR_INSET_DP = 96;

const coveredHeight = (coords?: { height?: number; screenY?: number } | null): number => {
  const reported = coords?.height ?? 0;
  if (reported <= 0) return 0;
  if (Platform.OS !== 'android') return reported;
  const screenY = coords?.screenY;
  if (typeof screenY !== 'number' || screenY <= 0) return reported;
  const covered = Dimensions.get('window').height - screenY;
  if (!Number.isFinite(covered) || covered <= reported) return reported;
  return covered <= reported + MAX_BAR_INSET_DP ? Math.round(covered) : reported;
};

export function useKeyboardHeight(): number {
  // A screen can open while the keyboard is already up (returning from another
  // screen), and no show event fires then. Start from whatever the keyboard
  // reports right now.
  const [height, setHeight] = useState(() => coveredHeight(Keyboard.metrics?.()));

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    let timers: ReturnType<typeof setTimeout>[] = [];

    const clearTimers = () => {
      timers.forEach(clearTimeout);
      timers = [];
    };

    const readMetrics = () => {
      const measured = coveredHeight(Keyboard.metrics?.());
      if (measured > 0) setHeight(measured);
    };

    const onShow = (event: { endCoordinates?: { height?: number; screenY?: number } }) => {
      setHeight(coveredHeight(event.endCoordinates));
      clearTimers();
      timers = RECHECK_DELAYS_MS.map((delay) => setTimeout(readMetrics, delay));
    };
    const onHide = () => {
      clearTimers();
      setHeight(0);
    };

    const onShowListener = Keyboard.addListener(showEvent, onShow);
    const onHideListener = Keyboard.addListener(hideEvent, onHide);

    return () => {
      clearTimers();
      onShowListener.remove();
      onHideListener.remove();
    };
  }, []);

  return height;
}

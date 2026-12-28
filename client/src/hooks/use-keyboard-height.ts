import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/**
 * Height of the software keyboard in dp, 0 while it is closed.
 *
 * Android builds run edge-to-edge (Expo SDK 54 and later), so the window no
 * longer shrinks when the keyboard opens: anything anchored to the bottom of
 * the screen stays where it is and ends up behind the keyboard. Padding by the
 * height the keyboard reports is what keeps a bottom-anchored composer or sheet
 * above it.
 *
 * The show event is not always enough on its own: on a cold screen it can fire
 * before the layout settles and report a height of 0, which left the composer
 * under the keyboard until the next open. After every show the height is
 * re-read a few times so the composer lands above the keyboard the first time.
 */
const RECHECK_DELAYS_MS = [80, 200, 450];

export function useKeyboardHeight(): number {
  // A screen can open while the keyboard is already up (returning from another
  // screen), and no show event fires then. Start from whatever the keyboard
  // reports right now.
  const [height, setHeight] = useState(() => Keyboard.metrics?.()?.height ?? 0);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    let timers: ReturnType<typeof setTimeout>[] = [];

    const clearTimers = () => {
      timers.forEach(clearTimeout);
      timers = [];
    };

    const readMetrics = () => {
      const measured = Keyboard.metrics?.()?.height ?? 0;
      if (measured > 0) setHeight(measured);
    };

    const onShow = (event: { endCoordinates?: { height?: number } }) => {
      const reported = event.endCoordinates?.height ?? 0;
      setHeight(reported);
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

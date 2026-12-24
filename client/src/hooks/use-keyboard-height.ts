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
 */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const onShow = Keyboard.addListener(showEvent, (event) => {
      setHeight(event.endCoordinates?.height ?? 0);
    });
    const onHide = Keyboard.addListener(hideEvent, () => setHeight(0));

    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, []);

  return height;
}

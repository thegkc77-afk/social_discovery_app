import { Tabs } from 'expo-router';
import PushPermissionPrompt from '../../components/PushPermissionPrompt';

/**
 * The four bottom-tab screens live under this layout so the navigator keeps
 * each one mounted. Switching tabs then paints the screen that is already
 * there instead of rebuilding it and firing its requests again.
 *
 * Every screen draws its own BottomNavBar, so the navigator's own bar is
 * switched off rather than duplicated.
 *
 * The notification question lives here because this layout only mounts for a
 * signed-in person who is past onboarding, which is exactly the moment to ask.
 */
export default function TabsLayout() {
  return (
    <>
      <Tabs
        screenOptions={{ headerShown: false }}
        tabBar={() => null}
      />
      <PushPermissionPrompt />
    </>
  );
}

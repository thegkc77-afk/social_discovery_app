import { useEffect } from 'react';
import { Platform } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { OnboardingProvider } from '../context/OnboardingContext';
import { FONT_FILES } from '../components/ui/AppText';
import OnboardingRouteGuard from '../components/OnboardingRouteGuard';
import { refreshStoredLocation } from '../services/live-location';

export default function RootLayout() {
  const [fontsLoaded] = useFonts(FONT_FILES);
  const router = useRouter();
  // Notification permission is asked for after sign-in, from the tabs layout,
  // never while the app is opening: see components/PushPermissionPrompt.

  // A saved location is what other people's distances are measured against, so
  // it is refreshed when the app opens rather than only when somebody remembers
  // to edit their profile. Throttled and silent; see services/live-location.
  useEffect(() => {
    void refreshStoredLocation();
  }, []);

  // A tapped push opens the screen it is about: a like opens that person's
  // profile, a match or a chat opens the conversation.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let subscription: { remove?: () => void } | undefined;
    let cancelled = false;

    const open = (data: Record<string, any>) => {
      if (!data) return;
      if (data.type === 'like' && typeof data.userId === 'string' && data.userId) {
        router.push({ pathname: '/people/[id]', params: { id: data.userId } });
        return;
      }
      if (data.type === 'chat' && typeof data.matchId === 'string' && data.matchId) {
        router.push(`/chats/${data.matchId}`);
        return;
      }
      if (data.type === 'match' && typeof data.matchId === 'string' && data.matchId) {
        // Straight into the conversation with the new match: the point of the
        // notification is to start talking, not to show a screen about it.
        router.push({
          pathname: '/chats/[id]',
          params: { id: data.userId || '', matchId: data.matchId, topic: data.topic || 'General' },
        });
        return;
      }
      if (data.type === 'talk-now' && typeof data.matchId === 'string' && data.matchId) {
        router.push({
          pathname: '/match',
          params: { matchId: data.matchId, userId: data.userId || '', topic: data.topic || 'General' },
        });
      }
    };

    (async () => {
      try {
        const Notifications: any = require('expo-notifications');
        const last = await Notifications.getLastNotificationResponseAsync?.();
        if (!cancelled && last) {
          open(last?.notification?.request?.content?.data || {});
        }
        subscription = Notifications.addNotificationResponseReceivedListener((response: any) => {
          open(response?.notification?.request?.content?.data || {});
        });
      } catch {
        // No push support on this build; the in-app list still works.
      }
    })();

    return () => { cancelled = true; subscription?.remove?.(); };
  }, [router]);
  if (!fontsLoaded) return null;

  return (
    <SafeAreaProvider>
      <OnboardingProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{ headerShown: false }} />
        <OnboardingRouteGuard />
      </OnboardingProvider>
    </SafeAreaProvider>
  );
}

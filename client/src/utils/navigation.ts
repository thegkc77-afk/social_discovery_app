import { useEffect } from 'react';
import { BackHandler } from 'react-native';
import { useRouter, type Href } from 'expo-router';

export type AppRouter = ReturnType<typeof useRouter>;

/**
 * Safely navigates back if a previous screen exists in the navigator stack.
 * Otherwise replaces the current route with the provided fallback route
 * to prevent unhandled `GO_BACK` errors.
 */
export function safeBack(router: AppRouter, fallback: Href = '/talk-now'): void {
  if (router.canGoBack()) {
    router.back();
  } else {
    router.replace(fallback);
  }
}

/**
 * Handles the Android hardware back button safely for screens that may have
 * been opened via `router.replace()`, deep link, or reload (empty back stack).
 */
export function useSafeHardwareBack(
  router: AppRouter,
  fallback: Href,
  onBeforeBack?: () => boolean
): void {
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (onBeforeBack && onBeforeBack()) {
        return true;
      }
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace(fallback);
      }
      return true;
    });

    return () => subscription.remove();
  }, [router, fallback, onBeforeBack]);
}

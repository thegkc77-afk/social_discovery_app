import { useEffect, useRef } from 'react';
import { AppState, AppStateStatus, Platform } from 'react-native';
import { resumeSocket } from '../services/socket';

/**
 * Runs `refresh` when the app comes back to the foreground, and re-arms the
 * socket on the way in.
 *
 * A phone that was locked, or that lost its network for a minute, comes back
 * with a dead connection and a screen full of stale data. Nothing noticed
 * before: the screen kept its old list and its old idea of the connection until
 * the person touched something, and the first thing they touched then waited
 * out a request deadline. This puts the app back in touch on its own.
 */
export function useAppResumeRefresh(refresh: () => void) {
  const latest = useRef(refresh);

  useEffect(() => {
    latest.current = refresh;
  }, [refresh]);

  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    let previous: AppStateStatus = AppState.currentState;
    const subscription = AppState.addEventListener('change', (next: AppStateStatus) => {
      const wasAway = previous !== 'active';
      previous = next;
      if (next !== 'active' || !wasAway) return;
      void resumeSocket();
      latest.current();
    });
    return () => subscription.remove();
  }, []);
}

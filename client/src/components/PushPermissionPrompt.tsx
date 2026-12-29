import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Bell } from 'lucide-react-native';
import { Text } from './ui/AppText';
import { D, R, T, card } from '../constants/design';
import { getAccessToken, getPushPromptState, setPushPromptState } from '../utils/storage';
import { registerPushToken } from '../services/notifications';

/**
 * Asks for notification permission at a moment that makes sense, not while the
 * app is opening.
 *
 * It renders nothing until there is a session, and it is mounted by the tabs
 * layout, so the question arrives once the person is actually inside the app,
 * which in practice is the end of onboarding or the first launch after signing
 * in. Before the system dialog appears, a short explanation says what the
 * notifications are for, because the system dialog cannot be shown twice in a
 * row and a blind prompt is the usual reason people refuse it.
 *
 * A refusal is remembered: one more ask on a later launch, then never again.
 * If the OS has stopped allowing the dialog, the answer is recorded and the
 * question is not repeated either.
 */
export default function PushPermissionPrompt() {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const checked = useRef(false);

  useEffect(() => {
    if (checked.current) return;
    checked.current = true;
    void (async () => {
      if (Platform.OS === 'web') return;
      const token = await getAccessToken();
      if (!token) return;
      const state = await getPushPromptState();
      if (state === 'declined_twice') return;

      try {
        const Notifications: any = require('expo-notifications');
        const current = await Notifications.getPermissionsAsync();
        if (current?.status === 'granted') {
          await setPushPromptState('granted');
          // Permission was given earlier, maybe before a reinstall: make sure
          // this device's token is on the server.
          void registerPushToken();
          return;
        }
        if (current?.canAskAgain === false) {
          // The system will not show the dialog again, so asking would only
          // produce an explanation with no action behind it.
          await setPushPromptState('declined_twice');
          return;
        }
        setVisible(true);
      } catch {
        // No push support in this build; nothing to ask about.
      }
    })();
  }, []);

  const allow = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await registerPushToken();
      if (result === 'registered') {
        await setPushPromptState('granted');
      } else if (result === 'denied') {
        await setPushPromptState('declined');
      }
      setVisible(false);
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const later = useCallback(async () => {
    const state = await getPushPromptState();
    await setPushPromptState(state === 'declined' ? 'declined_twice' : 'declined');
    setVisible(false);
  }, []);

  if (!visible) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => { void later(); }}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <Bell size={22} color={D.pink} />
          </View>
          <Text style={styles.title}>Turn on notifications?</Text>
          <Text style={styles.body}>
            We only send a match, a new message or a Talk Now invite. No promos, no reminders,
            and you can turn each one off in Settings.
          </Text>
          <TouchableOpacity style={styles.primaryBtn} onPress={() => { void allow(); }} activeOpacity={0.85} disabled={busy}>
            <Text style={styles.primaryText}>{busy ? 'Turning on...' : 'Turn on'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => { void later(); }} activeOpacity={0.7} disabled={busy}>
            <Text style={styles.secondaryText}>Not now</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(26,17,25,0.45)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 },
  card: { ...card, width: '100%', padding: 22, alignItems: 'center', gap: 10 },
  iconCircle: {
    width: 46, height: 46, borderRadius: R.pill, backgroundColor: D.pink50,
    alignItems: 'center', justifyContent: 'center', marginBottom: 2,
  },
  title: { ...T.title, textAlign: 'center' },
  body: { ...T.small, fontSize: 13.5, lineHeight: 20, textAlign: 'center', color: D.muted },
  primaryBtn: {
    width: '100%', height: 48, borderRadius: R.pill, backgroundColor: D.pink,
    alignItems: 'center', justifyContent: 'center', marginTop: 8,
  },
  primaryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  secondaryBtn: { paddingVertical: 10 },
  secondaryText: { color: D.muted, fontWeight: '600', fontSize: 14 },
});

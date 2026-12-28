import React, { useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Bell, MessageCircle, Sparkles, Zap, Volume2, Wifi } from 'lucide-react-native';
import { Text } from '../../components/ui/AppText';
import { SettingsScreen, SettingsSection, SettingsToggleRow } from '../../components/settings/SettingsUI';
import { D, T } from '../../constants/design';
import { fetchNotificationPrefs, saveNotificationPrefs, type NotificationPrefs } from '../../services/notifications';
import { getSecureItem, setSecureItem } from '../../utils/storage';

const APP_PREF_KEY = 'vibematch_app_preferences';

export default function NotificationsScreen() {
  const [prefs, setPrefs] = useState<NotificationPrefs>({ newMatches: true, newMessages: true, talkNow: true });
  const [busyKey, setBusyKey] = useState<keyof NotificationPrefs | null>(null);
  const [error, setError] = useState('');
  const [appPrefs, setAppPrefs] = useState({ soundHaptics: true, dataSaver: false });

  useEffect(() => {
    let active = true;
    void fetchNotificationPrefs()
      .then((value) => { if (active) setPrefs(value); })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : 'Could not load notification settings.'); });
    void (async () => {
      const stored = await getSecureItem(APP_PREF_KEY);
      if (!stored || !active) return;
      try {
        const parsed = JSON.parse(stored);
        setAppPrefs({ soundHaptics: parsed.soundHaptics !== false, dataSaver: parsed.dataSaver === true });
      } catch {
        // A corrupt local value falls back to the defaults above.
      }
    })();
    return () => { active = false; };
  }, []);

  const toggle = async (key: keyof NotificationPrefs) => {
    if (busyKey) return;
    const previous = prefs;
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    setBusyKey(key);
    setError('');
    try {
      setPrefs(await saveNotificationPrefs({ [key]: next[key] }));
    } catch (e) {
      setPrefs(previous);
      setError(e instanceof Error ? e.message : 'Could not save that setting.');
    } finally {
      setBusyKey(null);
    }
  };

  const saveAppPrefs = async (next: { soundHaptics: boolean; dataSaver: boolean }) => {
    setAppPrefs(next);
    await setSecureItem(APP_PREF_KEY, JSON.stringify(next));
  };

  return (
    <SettingsScreen title="Notifications">
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <SettingsSection title="Push notifications">
        <SettingsToggleRow
          icon={<Sparkles size={18} color={D.pink} strokeWidth={2.2} />}
          title="New Matches"
          subtitle="When someone starts a chat with you"
          value={prefs.newMatches}
          onValueChange={() => { void toggle('newMatches'); }}
          busy={busyKey === 'newMatches'}
        />
        <SettingsToggleRow
          icon={<MessageCircle size={18} color={D.pink} strokeWidth={2.2} />}
          title="New Messages"
          subtitle="When someone replies in a chat"
          value={prefs.newMessages}
          onValueChange={() => { void toggle('newMessages'); }}
          busy={busyKey === 'newMessages'}
        />
        <SettingsToggleRow
          icon={<Zap size={18} color={D.pink} strokeWidth={2.2} />}
          title="Talk Now Requests"
          subtitle="When someone is free to talk right now"
          value={prefs.talkNow}
          onValueChange={() => { void toggle('talkNow'); }}
          busy={busyKey === 'talkNow'}
          isLast
        />
      </SettingsSection>

      <SettingsSection title="On this device">
        <SettingsToggleRow
          icon={<Volume2 size={18} color={D.pink} strokeWidth={2.2} />}
          title="Sound & Haptics"
          subtitle="Feedback when you tap"
          value={appPrefs.soundHaptics}
          onValueChange={() => { void saveAppPrefs({ ...appPrefs, soundHaptics: !appPrefs.soundHaptics }); }}
        />
        <SettingsToggleRow
          icon={<Wifi size={18} color={D.pink} strokeWidth={2.2} />}
          title="Data Saver"
          subtitle="Load photos in lower quality"
          value={appPrefs.dataSaver}
          onValueChange={() => { void saveAppPrefs({ ...appPrefs, dataSaver: !appPrefs.dataSaver }); }}
          isLast
        />
      </SettingsSection>
      <View style={styles.note}>
        <Bell size={14} color={D.muted2} strokeWidth={2} />
        <Text style={styles.noteText}>Push settings are saved to your account, so they follow you to a new phone.</Text>
      </View>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  error: { ...T.small, color: '#9D174D', marginVertical: 8, marginHorizontal: 4 },
  note: { flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 18, marginHorizontal: 6 },
  noteText: { ...T.caption, flex: 1 },
});

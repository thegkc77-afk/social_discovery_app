import React, { useCallback, useState } from 'react';
import { View, StyleSheet, ActivityIndicator, TouchableOpacity } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Eye, UserX, ShieldCheck, AlertTriangle } from 'lucide-react-native';
import { Text } from '../../components/ui/AppText';
import {
  SettingsScreen, SettingsSection, SettingsRow, SettingsToggleRow,
} from '../../components/settings/SettingsUI';
import { D, T } from '../../constants/design';
import { getDiscoveryPreferences } from '../../services/discoveryPreferences';
import { fetchBlockedUsers, unblockUser, type BlockedUser } from '../../services/chat';

export default function PrivacyScreen() {
  const [visible, setVisible] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState<BlockedUser[]>([]);
  const [blockedLoading, setBlockedLoading] = useState(true);

  const load = useCallback(async () => {
    setError('');
    try {
      const prefs = await getDiscoveryPreferences();
      setVisible(prefs.profileVisible);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your privacy settings.');
    }
    try {
      setBlocked(await fetchBlockedUsers());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load blocked users.');
    } finally {
      setBlockedLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const toggleVisibility = async () => {
    if (busy || visible === null) return;
    const next = !visible;
    setVisible(next);
    setBusy(true);
    try {
      const saved = await getDiscoveryPreferences({ profileVisible: next });
      setVisible(saved.profileVisible);
    } catch (e) {
      setVisible(!next);
      setError(e instanceof Error ? e.message : 'Could not save that setting.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnblock = async (id: string) => {
    try {
      await unblockUser(id);
      setBlocked((users) => users.filter((user) => user.id !== id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not unblock this user.');
    }
  };

  return (
    <SettingsScreen title="Privacy & Safety">
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}

      <SettingsSection title="Who can find you">
        <SettingsToggleRow
          icon={<Eye size={18} color={D.pink} strokeWidth={2.2} />}
          title="Profile Visibility"
          subtitle={visible === null ? 'Loading...' : visible ? 'Visible in Discovery' : 'Hidden from Discovery'}
          value={visible ?? true}
          onValueChange={() => { void toggleVisibility(); }}
          busy={busy}
          isLast
        />
      </SettingsSection>

      <SettingsSection title="Blocked users">
        {blockedLoading ? (
          <View style={styles.loadingRow}><ActivityIndicator color={D.pink} /></View>
        ) : blocked.length === 0 ? (
          <View style={styles.emptyRow}><Text style={styles.emptyText}>You have not blocked anyone.</Text></View>
        ) : (
          blocked.map((user, index) => (
            <SettingsRow
              key={user.id}
              icon={<UserX size={18} color={D.pink} strokeWidth={2.2} />}
              title={user.name}
              subtitle="Tap to unblock"
              onPress={() => { void handleUnblock(user.id); }}
              isLast={index === blocked.length - 1}
            />
          ))
        )}
      </SettingsSection>

      <SettingsSection title="Safety">
        <SettingsRow
          icon={<ShieldCheck size={18} color={D.pink} strokeWidth={2.2} />}
          title="Safety Center"
          subtitle="Meet in public, never share money or OTPs"
          onPress={() => {}}
          disabled
        />
        <SettingsRow
          icon={<AlertTriangle size={18} color={D.pink} strokeWidth={2.2} />}
          title="Report someone"
          subtitle="Use Report inside any chat or profile"
          onPress={() => {}}
          disabled
          isLast
        />
      </SettingsSection>
      <Text style={styles.note}>
        VibeMatch is an 18+ community. Report anything that feels off from the chat or profile it came from; reports reach our team with the message attached.
      </Text>
      <TouchableOpacity onPress={() => { void load(); }} style={styles.refresh}><Text style={styles.refreshText}>Refresh</Text></TouchableOpacity>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  error: { ...T.small, color: '#9D174D', marginVertical: 8, marginHorizontal: 4 },
  loadingRow: { paddingVertical: 20, alignItems: 'center' },
  emptyRow: { paddingVertical: 18, paddingHorizontal: 4 },
  emptyText: { ...T.small },
  note: { ...T.caption, marginTop: 16, marginHorizontal: 6, lineHeight: 16 },
  refresh: { alignItems: 'center', paddingVertical: 14 },
  refreshText: { ...T.small, color: D.pink600, fontWeight: '700' },
});

import React, { useEffect, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, Alert, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { Mail, Lock, LogOut, KeyRound } from 'lucide-react-native';
import { Text } from '../../components/ui/AppText';
import { SettingsScreen, SettingsSection, SettingsRow } from '../../components/settings/SettingsUI';
import { D, T } from '../../constants/design';
import { getOwnProfile, type OwnProfile } from '../../services/settings';
import { logoutUser } from '../../services/auth';

export default function SecurityScreen() {
  const router = useRouter();
  const [profile, setProfile] = useState<OwnProfile | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void getOwnProfile()
      .then((value) => { if (active) setProfile(value); })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : 'Could not load your account details.'); });
    return () => { active = false; };
  }, []);

  const signOut = async () => {
    const run = async () => {
      await logoutUser();
      router.replace('/onboarding/email');
    };
    if (Platform.OS === 'web') {
      if (window.confirm('Sign out of VibeMatch on this device?')) void run();
      return;
    }
    Alert.alert('Sign out', 'Sign out of VibeMatch on this device?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void run() },
    ]);
  };

  const email = profile?.email || '';

  return (
    <SettingsScreen title="Security">
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}

      <SettingsSection title="Sign-in">
        <SettingsRow
          icon={<Mail size={18} color={D.pink} strokeWidth={2.2} />}
          title="Email"
          subtitle={email || 'Loading...'}
        />
        <SettingsRow
          icon={<KeyRound size={18} color={D.pink} strokeWidth={2.2} />}
          title="Sign-in method"
          subtitle="A 6-digit code emailed to you. There is no password to leak."
          isLast
        />
      </SettingsSection>

      <SettingsSection title="Session">
        <SettingsRow
          icon={<Lock size={18} color={D.pink} strokeWidth={2.2} />}
          title="Two-factor authentication"
          subtitle="Not available yet. Sign-in already requires a code sent to your email."
          disabled
        />
        <SettingsRow
          icon={<LogOut size={18} color={D.pink} strokeWidth={2.2} />}
          title="Sign out of this device"
          onPress={() => { void signOut(); }}
          isLast
        />
      </SettingsSection>

      <Text style={styles.note}>
        Signing out clears this phone's access token. To end access everywhere, delete your account or change the email you sign in with.
      </Text>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  error: { ...T.small, color: '#9D174D', marginVertical: 8, marginHorizontal: 4 },
  note: { ...T.caption, marginTop: 16, marginHorizontal: 6, lineHeight: 16 },
});

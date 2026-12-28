import React, { useCallback, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, Alert, Platform, Linking } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import {
  User, Target, Heart, MapPin, Eye, Activity, Bell, Shield, Lock,
  HelpCircle, Info, FileText, LogOut, Trash2, Mail, BookOpen,
} from 'lucide-react-native';
import { Text } from '../../components/ui/AppText';
import {
  SettingsScreen, SettingsSection, SettingsRow, SettingsToggleRow,
} from '../../components/settings/SettingsUI';
import { D, R, T } from '../../constants/design';
import { logoutUser } from '../../services/auth';
import { getDiscoveryPreferences, type DiscoveryPreferences } from '../../services/discoveryPreferences';
import { PRIVACY_URL, TERMS_URL } from '../../config/legalUrls';

export default function SettingsHomeScreen() {
  const router = useRouter();
  const [discovery, setDiscovery] = useState<DiscoveryPreferences | null>(null);
  const [busyKey, setBusyKey] = useState<'profileVisible' | 'activeStatus' | null>(null);
  const [error, setError] = useState('');

  // Reload on focus so a change made on a child screen shows here on return.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void getDiscoveryPreferences()
        .then((value) => { if (active) { setDiscovery(value); setError(''); } })
        .catch((e) => { if (active) setError(e instanceof Error ? e.message : 'Could not load your discovery settings.'); });
      return () => { active = false; };
    }, [])
  );

  const togglePreference = async (key: 'profileVisible' | 'activeStatus') => {
    if (!discovery || busyKey) return;
    const previous = discovery;
    const next = { ...discovery, [key]: !discovery[key] };
    setDiscovery(next);
    setBusyKey(key);
    setError('');
    try {
      setDiscovery(await getDiscoveryPreferences({ [key]: next[key] }));
    } catch (e) {
      setDiscovery(previous);
      setError(e instanceof Error ? e.message : 'Could not save that setting.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleLogout = () => {
    const run = async () => {
      await logoutUser();
      router.replace('/onboarding/email');
    };
    if (Platform.OS === 'web') {
      if (window.confirm('Log out of VibeMatch?')) void run();
      return;
    }
    Alert.alert('Log Out', 'Are you sure you want to log out of VibeMatch?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log Out', style: 'destructive', onPress: () => void run() },
    ]);
  };

  const distanceLabel = discovery ? `${discovery.discoveryRadiusKm} km` : '';

  return (
    <SettingsScreen title="Settings" fallback="/profile">
      <SettingsSection title="Account">
        <SettingsRow
          icon={<User size={18} color={D.pink} strokeWidth={2.2} />}
          title="Edit Profile"
          subtitle="Photos, bio, interests and details"
          onPress={() => router.push('/settings/edit-profile')}
        />
        <SettingsRow
          icon={<Target size={18} color={D.pink} strokeWidth={2.2} />}
          title="Matching Preferences"
          subtitle="Who you want to meet and what you share"
          onPress={() => router.push('/settings/matching-preferences')}
        />
        <SettingsRow
          icon={<Heart size={18} color={D.pink} strokeWidth={2.2} />}
          title="Dating Preferences"
          subtitle="Goals, intentions and lifestyle"
          onPress={() => router.push('/settings/dating-preferences')}
        />
        <SettingsRow
          icon={<Mail size={18} color={D.pink} strokeWidth={2.2} />}
          title="Email"
          subtitle="The address you sign in with"
          onPress={() => router.push('/settings/security')}
          isLast
        />
      </SettingsSection>

      <SettingsSection title="Discovery">
        <SettingsRow
          icon={<MapPin size={18} color={D.pink} strokeWidth={2.2} />}
          title="Discovery Distance"
          subtitle="How far away people can be"
          value={distanceLabel}
          onPress={() => router.push('/settings/distance')}
        />
        <SettingsToggleRow
          icon={<Eye size={18} color={D.pink} strokeWidth={2.2} />}
          title="Profile Visibility"
          subtitle={discovery ? (discovery.profileVisible ? 'Visible in Discovery' : 'Hidden from Discovery') : 'Loading...'}
          value={discovery?.profileVisible ?? true}
          onValueChange={() => { void togglePreference('profileVisible'); }}
          busy={busyKey === 'profileVisible'}
        />
        <SettingsToggleRow
          icon={<Activity size={18} color={D.pink} strokeWidth={2.2} />}
          title="Active Status"
          subtitle={discovery ? (discovery.activeStatus ? 'Show when you were last active' : 'Hide your activity') : 'Loading...'}
          value={discovery?.activeStatus ?? true}
          onValueChange={() => { void togglePreference('activeStatus'); }}
          busy={busyKey === 'activeStatus'}
          isLast
        />
      </SettingsSection>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}

      <SettingsSection title="Preferences">
        <SettingsRow
          icon={<Bell size={18} color={D.pink} strokeWidth={2.2} />}
          title="Notifications"
          subtitle="Matches, messages and Talk Now"
          onPress={() => router.push('/settings/notifications')}
        />
        <SettingsRow
          icon={<Shield size={18} color={D.pink} strokeWidth={2.2} />}
          title="Privacy & Safety"
          subtitle="Blocked users, visibility and safety tools"
          onPress={() => router.push('/settings/privacy')}
        />
        <SettingsRow
          icon={<Lock size={18} color={D.pink} strokeWidth={2.2} />}
          title="Security"
          subtitle="Sign-in and account protection"
          onPress={() => router.push('/settings/security')}
          isLast
        />
      </SettingsSection>

      <SettingsSection title="Support">
        <SettingsRow
          icon={<BookOpen size={18} color={D.pink} strokeWidth={2.2} />}
          title="FAQs"
          subtitle="Quick answers about matches, privacy and your account"
          onPress={() => router.push('/settings/faq')}
        />
        <SettingsRow
          icon={<HelpCircle size={18} color={D.pink} strokeWidth={2.2} />}
          title="Help & Support"
          subtitle="Get answers or contact us"
          onPress={() => router.push('/settings/help')}
        />
        <SettingsRow
          icon={<Info size={18} color={D.pink} strokeWidth={2.2} />}
          title="About VibeMatch"
          subtitle="Version and legal"
          onPress={() => router.push('/settings/about')}
        />
        <SettingsRow
          icon={<FileText size={18} color={D.pink} strokeWidth={2.2} />}
          title="Terms & Conditions"
          onPress={() => { void Linking.openURL(TERMS_URL); }}
        />
        <SettingsRow
          icon={<Shield size={18} color={D.pink} strokeWidth={2.2} />}
          title="Privacy Policy"
          onPress={() => { void Linking.openURL(PRIVACY_URL); }}
        />
        <SettingsRow
          icon={<LogOut size={18} color={D.pink} strokeWidth={2.2} />}
          title="Log Out"
          onPress={handleLogout}
        />
        <SettingsRow
          icon={<Trash2 size={18} color="#B91C1C" strokeWidth={2.2} />}
          title="Delete Account"
          subtitle="Permanently remove your profile and data"
          onPress={() => router.push('/settings/delete-account')}
          destructive
          isLast
        />
      </SettingsSection>

      <Text style={styles.footer}>VibeMatch · Dating × Social Discovery</Text>
      <Text style={styles.version}>Version 1.0.0</Text>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  error: { ...T.small, color: '#9D174D', marginTop: 8, marginHorizontal: 4 },
  footer: { textAlign: 'center', fontSize: 12.5, fontWeight: '500', color: D.muted2, marginTop: 26 },
  version: { textAlign: 'center', fontSize: 11, fontWeight: '500', color: D.muted2, marginTop: 4 },
});

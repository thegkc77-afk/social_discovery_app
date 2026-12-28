import React from 'react';
import { StyleSheet, Linking, View } from 'react-native';
import { FileText, Shield, Heart } from 'lucide-react-native';
import { Text } from '../../components/ui/AppText';
import { SettingsScreen, SettingsSection, SettingsRow } from '../../components/settings/SettingsUI';
import { D, T } from '../../constants/design';
import { PRIVACY_URL, TERMS_URL } from '../../config/legalUrls';
import VibeMatchLogo, { VibeMatchWordmark } from '../../components/ui/VibeMatchLogo';

export default function AboutScreen() {
  return (
    <SettingsScreen title="About VibeMatch">
      <View style={styles.hero}>
        <VibeMatchLogo size={72} />
        <VibeMatchWordmark size={24} light={false} style={{ marginTop: 12 }} />
        <Text style={styles.tagline}>Hyperlocal vibes for the next generation</Text>
        <Text style={styles.version}>Version 1.0.0</Text>
      </View>

      <SettingsSection title="Legal">
        <SettingsRow
          icon={<FileText size={18} color={D.pink} strokeWidth={2.2} />}
          title="Terms & Conditions"
          onPress={() => { void Linking.openURL(TERMS_URL); }}
        />
        <SettingsRow
          icon={<Shield size={18} color={D.pink} strokeWidth={2.2} />}
          title="Privacy Policy"
          onPress={() => { void Linking.openURL(PRIVACY_URL); }}
          isLast
        />
      </SettingsSection>

      <View style={styles.footerRow}>
        <Heart size={13} color={D.muted2} strokeWidth={2} />
        <Text style={styles.footer}>Made in India for people who would rather meet than scroll.</Text>
      </View>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', paddingVertical: 26 },
  tagline: { ...T.small, marginTop: 8, textAlign: 'center' },
  version: { ...T.caption, marginTop: 6 },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 20, marginHorizontal: 6 },
  footer: { ...T.caption, flex: 1 },
});

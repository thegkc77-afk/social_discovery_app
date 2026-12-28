import React from 'react';
import { StyleSheet, Linking } from 'react-native';
import { Mail, MessageSquare, HelpCircle, Bug } from 'lucide-react-native';
import { Text } from '../../components/ui/AppText';
import { SettingsScreen, SettingsSection, SettingsRow } from '../../components/settings/SettingsUI';
import { D, T } from '../../constants/design';

const SUPPORT_EMAIL = 'vibematch10@gmail.com';

export default function HelpScreen() {
  return (
    <SettingsScreen title="Help & Support">
      <SettingsSection title="Contact us">
        <SettingsRow
          icon={<Mail size={18} color={D.pink} strokeWidth={2.2} />}
          title="Email support"
          subtitle={SUPPORT_EMAIL}
          onPress={() => { void Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=VibeMatch%20support`); }}
        />
        <SettingsRow
          icon={<Bug size={18} color={D.pink} strokeWidth={2.2} />}
          title="Report a problem"
          subtitle="Tell us what went wrong and we will look into it"
          onPress={() => { void Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=VibeMatch%20bug%20report`); }}
          isLast
        />
      </SettingsSection>

      <SettingsSection title="Common questions">
        <SettingsRow
          icon={<HelpCircle size={18} color={D.pink} strokeWidth={2.2} />}
          title="How do I get more matches?"
          subtitle="Complete your profile, add photos and set a wider discovery distance."
          disabled
        />
        <SettingsRow
          icon={<MessageSquare size={18} color={D.pink} strokeWidth={2.2} />}
          title="Someone is behaving badly"
          subtitle="Open their chat or profile and use Report. Blocks hide them from Discovery."
          disabled
        />
        <SettingsRow
          icon={<HelpCircle size={18} color={D.pink} strokeWidth={2.2} />}
          title="Can I delete my account?"
          subtitle="Yes, from Settings then Delete Account. It removes your profile, photos and chats."
          disabled
          isLast
        />
      </SettingsSection>
      <Text style={styles.note}>We reply to support email within one working day.</Text>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  note: { ...T.caption, marginTop: 16, marginHorizontal: 6 },
});

import React, { useState } from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { Text } from '../../components/ui/AppText';
import { SettingsScreen, SettingsSection } from '../../components/settings/SettingsUI';
import { D, T } from '../../constants/design';

/**
 * Static answers, written from how this app actually behaves. Nothing here
 * calls the API, so the screen still works when the backend does not answer.
 */
const FAQS: { question: string; answer: string }[] = [
  {
    question: 'How does VibeMatch work, and how does a match happen?',
    answer:
      'Explore shows people near you who are inside your discovery distance and have not hidden their profile. Tap the heart on a card to like someone. They get a notification, and when they like you back you both match and the chat opens. Until you have both liked each other no chat opens, so nobody can message you without your yes.\n\nLikes and matches collect behind the heart in the Explore header, with a badge for anything new, and the same alert arrives as a push when the app is closed.\n\nTalk Now works differently. It pairs you with someone who is free right now and picked the same topic as you, within your distance, and that pairing lasts up to 15 minutes. If nobody is on your topic you can switch to General Talk instead of waiting.\n\nPassing only hides that card until you refresh. Blocking is the permanent option.',
  },
  {
    question: 'How do I change my photos or my profile details?',
    answer:
      'Open Settings, then Edit Profile. Everything is on that one screen: photos, name, date of birth, gender, bio, education, occupation, location, Looking for, interests, hobbies, gaming interests and up to three prompts.\n\nYou can keep up to 4 photos, each under 5 MB. Tap Add to pick one, tap the cross on a photo to remove it, then Save Changes. The app saves to your account and returns to Settings. Editing never sends you back into onboarding.',
  },
  {
    question: 'What is face verification, and why does it exist?',
    answer:
      'When you sign in, VibeMatch asks for one selfie before the app opens. It compares that selfie with your main profile photo, to confirm the profile really is you.\n\nThe comparison runs on your phone. The selfie is never uploaded and no photo is stored: only a small numerical fingerprint of your profile photo is kept, on this device.\n\nIf it matches, you go straight in. If it does not, you get two more tries with a hint about light and angle. After three tries you can continue without the check and try again at your next sign-in, or change your main photo and start fresh.\n\nOne limit worth knowing: the public "verified" badge is not granted yet. The check confirms you on this phone, but it does not put a badge on your profile, and nothing in the app requires one to browse, chat or match.',
  },
  {
    question: 'How do I report or block someone?',
    answer:
      'Open their chat or profile and choose Report. Pick a reason: harassment or threats, spam or a fake profile, nudity or sexual content, someone under 18, a scam, or something else. The report reaches our team with the message attached.\n\nBlock is separate. A blocked person disappears from your Explore and Talk Now, cannot message you, and you disappear from theirs. You can undo it later in Settings, Privacy & Safety, Blocked users.',
  },
  {
    question: 'What happens when I delete my account?',
    answer:
      'Settings, then Delete Account. It lists exactly what will go, asks why you are leaving (optional), and emails a 6-digit code to your address. Typing that code and confirming deletes the account.\n\nThat removes your profile, photos, bio, interests, hobbies, prompts, likes, matches, messages, discovery and dating preferences, saved location, notification tokens and blocks. It cannot be undone. The same email can sign up again later as a brand new account. Logging out is not deletion.',
  },
  {
    question: 'What about my privacy, and where does my data go?',
    answer:
      'Your profile and photos are stored in VibeMatch\u2019s own database on our servers. The app carries no advertising SDK, and your data is not sold.\n\nThe selfie check never leaves your phone: the photo you take is compared on the device and then discarded, and only a small fingerprint of your profile photo is kept locally.\n\nYour location is used to work out who is nearby. Other people only ever see a distance band such as "Within 5 km", never your coordinates. Profiles you hide and people you block are left out of discovery entirely.\n\nYou can hide your profile or change your location at any time from Settings. VibeMatch is for adults: everyone must be 18 or older.',
  },
];

export default function FaqScreen() {
  const [open, setOpen] = useState<number | null>(0);

  return (
    <SettingsScreen title="FAQs" subtitle="Short answers about how VibeMatch works.">
      <SettingsSection>
        {FAQS.map((item, index) => {
          const expanded = open === index;
          return (
            <View key={item.question} style={[styles.item, index !== FAQS.length - 1 && styles.itemBorder]}>
              <TouchableOpacity
                onPress={() => setOpen(expanded ? null : index)}
                activeOpacity={0.75}
                style={styles.questionRow}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
              >
                <Text style={styles.question}>{item.question}</Text>
                {expanded
                  ? <ChevronUp size={18} color={D.muted} strokeWidth={2.2} />
                  : <ChevronDown size={18} color={D.muted} strokeWidth={2.2} />}
              </TouchableOpacity>
              {expanded ? <Text style={styles.answer}>{item.answer}</Text> : null}
            </View>
          );
        })}
      </SettingsSection>
      <Text style={styles.footnote}>Still stuck? Open Help & Support from Settings.</Text>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  item: { paddingVertical: 4 },
  itemBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: D.line },
  questionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  question: { ...T.rowTitle, flex: 1 },
  answer: { ...T.body, color: D.ink2, lineHeight: 21, paddingBottom: 14, paddingRight: 6 },
  footnote: { ...T.caption, marginTop: 18, marginHorizontal: 6 },
});

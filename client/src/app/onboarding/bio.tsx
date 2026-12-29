import React, { useRef, useState } from 'react';
import {
  View, StyleSheet, TextInput, TouchableOpacity, KeyboardAvoidingView, Platform, ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from '../../components/ui/AppText';
import { useRouter } from 'expo-router';
import { Colors } from '../../constants/theme';
import Button from '../../components/ui/Button';
import OnboardingHeader from '../../components/onboarding/OnboardingHeader';
import { updateBasicProfile } from '../../services/users';

/**
 * A short bio, between the photos and the interests.
 *
 * It is optional: Skip moves on without writing anything, so nobody is stuck
 * behind an empty text box. The counter stops at 150 characters, which is what
 * fits the card and the profile; the field itself still accepts more from
 * Settings, where the server's own 500-character limit is the ceiling.
 */
const MAX_BIO = 150;

export default function BioScreen() {
  const router = useRouter();
  const [bio, setBio] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);

  const goNext = () => router.push('/onboarding/interests');

  const handleContinue = async () => {
    if (sending.current || saving) return;
    const trimmed = bio.trim();
    if (!trimmed) { goNext(); return; }
    sending.current = true;
    setSaving(true);
    setError('');
    try {
      await updateBasicProfile({ bio: trimmed });
      goNext();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your bio. Try again, or skip it for now.');
    } finally {
      sending.current = false;
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <OnboardingHeader progress={4 / 6} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={styles.headerTextSection}>
            <Text style={styles.title}>Write a short bio</Text>
            <Text style={styles.description}>
              One or two lines about you. This is what people read before they say hello.
            </Text>
          </View>

          <View style={styles.inputWrapper}>
            <TextInput
              value={bio}
              onChangeText={(text) => { setBio(text); setError(''); }}
              style={styles.input}
              placeholder="Chai, cricket, and long drives. Ask me about the third one."
              placeholderTextColor="#C9A9B8"
              multiline
              maxLength={MAX_BIO}
              textAlignVertical="top"
            />
          </View>
          <Text style={styles.counter}>{bio.length}/{MAX_BIO}</Text>

          {error ? <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text> : null}

          <Button
            onPress={handleContinue}
            title={bio.trim() ? 'Continue' : 'Continue without a bio'}
            loading={saving}
            disabled={saving}
            style={styles.submitBtn}
          />
          <TouchableOpacity onPress={goNext} disabled={saving} style={styles.skipWrap} activeOpacity={0.7}>
            <Text style={styles.skipText}>Skip for now</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  flex: { flex: 1 },
  scrollContent: { paddingHorizontal: 24, paddingTop: 20, paddingBottom: 40 },
  headerTextSection: { width: '100%', marginBottom: 20 },
  title: {
    fontFamily: 'Playfair',
    fontSize: 32,
    fontWeight: '800',
    color: Colors.text,
    letterSpacing: -0.6,
    marginBottom: 8,
  },
  description: { fontSize: 15, color: Colors.textSecondary, fontWeight: '500', lineHeight: 22 },
  inputWrapper: {
    borderWidth: 1.5, borderColor: Colors.border, borderRadius: 20,
    backgroundColor: Colors.white, padding: 14, minHeight: 140,
  },
  input: { fontSize: 15.5, lineHeight: 22, color: Colors.text, minHeight: 112 },
  counter: {
    alignSelf: 'flex-end', marginTop: 6, marginRight: 4,
    fontSize: 12.5, fontWeight: '600', color: Colors.textSecondary,
  },
  errorText: { marginTop: 12, fontSize: 13.5, fontWeight: '600', color: '#B91C1C' },
  submitBtn: { marginTop: 24 },
  skipWrap: { alignItems: 'center', paddingVertical: 14 },
  skipText: { fontSize: 14.5, fontWeight: '600', color: Colors.textSecondary },
});

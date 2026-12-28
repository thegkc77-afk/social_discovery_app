import React, { useEffect, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, TextInput as RNTextInput, Alert, Platform, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { Trash2, ShieldCheck } from 'lucide-react-native';
import { Text } from '../../components/ui/AppText';
import { SettingsScreen, PrimaryButton, FieldLabel } from '../../components/settings/SettingsUI';
import { D, R, T, card } from '../../constants/design';
import { deleteAccountWithCode, getOwnProfile, requestDeletionCode } from '../../services/settings';
import { logoutUser } from '../../services/auth';

const DELETED_ITEMS = [
  'Your profile, photos, bio, interests, hobbies and prompts',
  'Your matches, conversations and messages',
  'Your discovery, matching and dating preferences',
  'Your saved location, notification tokens and blocks',
  'Your sign-in, so the same email starts fresh as a new account',
];

export default function DeleteAccountScreen() {
  const router = useRouter();
  const [step, setStep] = useState<'explain' | 'code'>('explain');
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    void getOwnProfile()
      .then((profile) => { if (active) setEmail(profile.email || ''); })
      .catch(() => { /* the deletion itself re-checks the session */ });
    return () => { active = false; };
  }, []);

  const sendCode = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { expiresInMinutes } = await requestDeletionCode();
      setStep('code');
      setNotice(`We emailed a 6-digit code to ${email || 'your address'}. It expires in ${expiresInMinutes} minutes.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send the verification code.');
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = () => {
    if (busy) return;
    if (!/^\d{6}$/.test(otp.trim())) { setError('Enter the 6-digit code from your email.'); return; }
    const run = async () => {
      setBusy(true);
      setError('');
      try {
        await deleteAccountWithCode(otp.trim(), reason.trim());
        await logoutUser();
        router.replace('/onboarding/email');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Your account could not be deleted. Nothing was changed.');
        setBusy(false);
      }
    };
    if (Platform.OS === 'web') {
      if (window.confirm('Delete your VibeMatch account permanently? This cannot be undone.')) void run();
      return;
    }
    Alert.alert(
      'Delete account permanently?',
      'This removes your profile, photos, matches and messages. It cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void run() },
      ]
    );
  };

  return (
    <SettingsScreen title="Delete Account" subtitle="This is permanent. It is not the same as logging out.">
      {error ? (
        <View style={styles.errorBox}>
          <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.warningCard}>
        <View style={styles.warningHeader}>
          <Trash2 size={18} color="#B91C1C" strokeWidth={2.4} />
          <Text style={styles.warningTitle}>What gets deleted</Text>
        </View>
        {DELETED_ITEMS.map((item) => (
          <View key={item} style={styles.bulletRow}>
            <Text style={styles.bulletDot}>•</Text>
            <Text style={styles.bullet}>{item}</Text>
          </View>
        ))}
        <Text style={styles.warningFoot}>
          We keep no profile data afterwards. Reports you filed are removed too. There is no undo.
        </Text>
      </View>

      {step === 'explain' ? (
        <>
          <FieldLabel>Why are you leaving? (optional)</FieldLabel>
          <RNTextInput
            value={reason}
            onChangeText={setReason}
            style={styles.reasonInput}
            placeholder="Tell us, it helps us fix things"
            placeholderTextColor="#C6BCC4"
            multiline
            maxLength={300}
            editable={!busy}
          />

          <View style={styles.verifyNote}>
            <ShieldCheck size={16} color={D.pink} strokeWidth={2.2} />
            <Text style={styles.verifyText}>To confirm it is you, we will email a 6-digit code to your address.</Text>
          </View>

          <PrimaryButton label="Continue" onPress={() => { void sendCode(); }} busy={busy} tone="danger" />
          <TouchableOpacity onPress={() => router.back()} style={styles.cancelWrap} disabled={busy}>
            <Text style={styles.cancel}>Cancel</Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          {notice ? <Text style={styles.notice}>{notice}</Text> : null}
          <FieldLabel>Verification code</FieldLabel>
          <RNTextInput
            value={otp}
            onChangeText={setOtp}
            style={styles.codeInput}
            keyboardType="number-pad"
            maxLength={6}
            placeholder="000000"
            placeholderTextColor="#C6BCC4"
            editable={!busy}
          />

          <PrimaryButton label="Delete my account permanently" onPress={confirmDelete} busy={busy} tone="danger" />
          <TouchableOpacity onPress={() => { void sendCode(); }} style={styles.cancelWrap} disabled={busy}>
            <Text style={styles.resend}>Send a new code</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => { setStep('explain'); setOtp(''); setError(''); }} style={styles.cancelWrap} disabled={busy}>
            <Text style={styles.cancel}>Go back</Text>
          </TouchableOpacity>
          {busy ? <View style={styles.busyRow}><ActivityIndicator color={D.pink} /><Text style={styles.busyText}>Deleting your account...</Text></View> : null}
        </>
      )}
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  errorBox: {
    backgroundColor: '#FDECEC', borderRadius: R.md, borderWidth: 1, borderColor: '#F3C9C9',
    paddingHorizontal: 12, paddingVertical: 10, marginTop: 12, marginBottom: 4,
  },
  error: { ...T.small, color: '#9D174D' },
  warningCard: { ...card, borderWidth: 1.2, borderColor: '#F3C9C9', backgroundColor: '#FFF7F7', padding: 16, marginBottom: 8 },
  warningHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  warningTitle: { ...T.headline, color: '#B91C1C' },
  bulletRow: { flexDirection: 'row', paddingRight: 4, marginBottom: 4 },
  bulletDot: { ...T.body, lineHeight: 21, color: D.ink2, width: 14 },
  bullet: { ...T.body, lineHeight: 21, color: D.ink2, flex: 1 },
  warningFoot: { ...T.caption, marginTop: 10, color: '#9D174D' },
  reasonInput: {
    borderWidth: 1.2, borderColor: D.line, borderRadius: R.md, backgroundColor: D.surface,
    paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: D.ink, minHeight: 78, textAlignVertical: 'top',
  },
  verifyNote: { flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 14, marginHorizontal: 4 },
  verifyText: { ...T.caption, flex: 1 },
  codeInput: {
    borderWidth: 1.2, borderColor: D.line, borderRadius: R.md, backgroundColor: D.surface,
    paddingHorizontal: 14, paddingVertical: 14, fontSize: 22, letterSpacing: 8, color: D.ink, textAlign: 'center',
  },
  notice: { ...T.small, color: D.ink2, marginVertical: 10, marginHorizontal: 4 },
  cancelWrap: { alignItems: 'center', paddingVertical: 12 },
  cancel: { ...T.small, color: D.muted, fontWeight: '500' },
  resend: { ...T.small, color: D.pink600, fontWeight: '500' },
  busyRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 10 },
  busyText: { ...T.caption },
});

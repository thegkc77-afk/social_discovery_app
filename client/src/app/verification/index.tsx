import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { CheckCircle2, Shield, ShieldAlert } from 'lucide-react-native';
import { Text } from '../../components/ui/AppText';
import Button from '../../components/ui/Button';
import VerificationFrame from '../../components/onboarding/VerificationFrame';
import { Colors } from '../../constants/theme';
import { MAX_SELFIE_ATTEMPTS } from '../../config/faceCheck';
import { getUserCache } from '../../utils/storage';
import {
  describeFaceError,
  ensureReference,
  verifySelfie,
} from '../../services/faceVerification';
import { markFaceCheckPassed } from '../../services/faceReference';

type Phase = 'intro' | 'camera' | 'processing' | 'passed' | 'failed' | 'blocked';

export default function FaceCheckScreen() {
  const router = useRouter();
  const [permission, requestPermission] = useCameraPermissions();
  const [phase, setPhase] = useState<Phase>('intro');
  const [message, setMessage] = useState('');
  const [attempts, setAttempts] = useState(0);
  const [similarity, setSimilarity] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const cameraRef = useRef<CameraView | null>(null);
  const busy = useRef(false);

  // The reference embedding is built from the main profile photo the first
  // time this runs, then reused until that photo changes.
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const cached = await getUserCache();
        const photoRef: string = cached?.profilePhotos?.[0] || cached?.avatar || '';
        if (!photoRef) return;
        await ensureReference(photoRef);
        if (active) setReady(true);
      } catch {
        // Reported when the user starts the check, so the intro stays readable.
        if (active) setReady(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const finish = useCallback(() => {
    markFaceCheckPassed();
    router.replace('/explore');
  }, [router]);

  const skip = useCallback(() => {
    markFaceCheckPassed();
    router.replace('/explore');
  }, [router]);

  const startCamera = async () => {
    setMessage('');
    try {
      const cached = await getUserCache();
      const photoRef: string = cached?.profilePhotos?.[0] || cached?.avatar || '';
      if (!photoRef) {
        setMessage('Add a profile photo first, then turn on the face check.');
        return;
      }
      await ensureReference(photoRef);
      setReady(true);
    } catch (error) {
      setMessage(describeFaceError(error));
      setReady(false);
      return;
    }
    if (!permission?.granted) {
      const result = await requestPermission();
      if (!result.granted) {
        setMessage('Allow camera access to take the selfie.');
        return;
      }
    }
    setPhase('camera');
  };

  const takeSelfie = async () => {
    if (busy.current || !cameraRef.current) return;
    busy.current = true;
    setPhase('processing');
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.8, skipProcessing: false });
      if (!photo?.uri) throw new Error('The camera did not return a photo.');
      const result = await verifySelfie(photo.uri);
      setSimilarity(result.similarity);
      if (result.matched) {
        setPhase('passed');
        markFaceCheckPassed();
      } else {
        const used = attempts + 1;
        setAttempts(used);
        if (used >= MAX_SELFIE_ATTEMPTS) {
          setPhase('blocked');
        } else {
          setMessage('That does not match your profile photo. Face the camera straight on, in good light, and try again.');
          setPhase('failed');
        }
      }
    } catch (error) {
      const used = attempts + 1;
      setAttempts(used);
      setMessage(describeFaceError(error));
      setPhase(used >= MAX_SELFIE_ATTEMPTS ? 'blocked' : 'failed');
    } finally {
      busy.current = false;
    }
  };

  if (phase === 'camera') {
    return (
      <View style={styles.cameraContainer}>
        <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing="front" />
        <VerificationFrame stepIndex={1} totalSteps={1} instruction="Line your face up inside the oval, then take the selfie.">
          <View style={StyleSheet.absoluteFill} />
        </VerificationFrame>
        <View style={styles.shutterRow}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Take selfie"
            onPress={takeSelfie}
            style={styles.shutter}
          />
        </View>
        <SafeAreaView style={styles.cameraTop} edges={['top']}>
          <Text style={styles.cameraHint}>Your selfie is checked on this phone and is not uploaded.</Text>
        </SafeAreaView>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        {phase === 'processing' ? (
          <>
            <ActivityIndicator size="large" color={Colors.pink} />
            <Text style={styles.title}>Checking your face</Text>
            <Text style={styles.description}>Matching your selfie against your profile photo, on this device.</Text>
          </>
        ) : phase === 'passed' ? (
          <>
            <CheckCircle2 size={48} color={Colors.success} />
            <Text style={styles.title}>It&apos;s you</Text>
            <Text style={styles.description}>
              Your selfie matches your profile photo. This check stays on your phone.
            </Text>
            <Button title="Continue" onPress={finish} />
          </>
        ) : phase === 'blocked' ? (
          <>
            <ShieldAlert size={48} color={Colors.darkPink} />
            <Text style={styles.title}>We could not confirm your face</Text>
            <Text style={styles.description}>
              {message || 'Try again next time you open VibeMatch, or update your profile photo.'}
            </Text>
            <Button title="Continue without the check" onPress={skip} />
          </>
        ) : phase === 'failed' ? (
          <>
            <ShieldAlert size={48} color={Colors.darkPink} />
            <Text style={styles.title}>That did not match</Text>
            <Text accessibilityRole="alert" style={styles.description}>{message}</Text>
            <Text style={styles.attempts}>
              Attempt {attempts} of {MAX_SELFIE_ATTEMPTS}
            </Text>
            <Button title="Try again" onPress={() => setPhase('camera')} />
            <TouchableOpacity onPress={skip} style={styles.linkButton} accessibilityRole="button">
              <Text style={styles.linkText}>Not now</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <Shield size={48} color={Colors.pink} />
            <Text style={styles.title}>Confirm it&apos;s you</Text>
            <Text style={styles.description}>
              Take a selfie so VibeMatch can check it against your profile photo. The match runs on your phone; your
              selfie is never uploaded or saved.
            </Text>
            {message ? <Text accessibilityRole="alert" style={styles.errorText}>{message}</Text> : null}
            {!ready && !message ? (
              <Text style={styles.description}>Preparing the face check…</Text>
            ) : null}
            <Button title="Take a selfie" onPress={startCamera} />
            <TouchableOpacity onPress={skip} style={styles.linkButton} accessibilityRole="button">
              <Text style={styles.linkText}>Skip for now</Text>
            </TouchableOpacity>
          </>
        )}
        {similarity !== null && phase === 'passed' ? (
          <Text style={styles.debug}>Match score {similarity.toFixed(2)}</Text>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 18, paddingHorizontal: 24 },
  title: { fontSize: 25, fontWeight: '700', color: Colors.text, textAlign: 'center' },
  description: { fontSize: 16, color: Colors.textSecondary, textAlign: 'center', lineHeight: 22 },
  errorText: { fontSize: 15, color: Colors.darkPink, textAlign: 'center', fontWeight: '600' },
  attempts: { fontSize: 14, color: Colors.textMuted },
  linkButton: { paddingVertical: 10 },
  linkText: { fontSize: 15, fontWeight: '600', color: Colors.pink },
  debug: { fontSize: 12, color: Colors.textMuted },
  cameraContainer: { flex: 1, backgroundColor: Colors.text },
  cameraTop: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center', paddingHorizontal: 24 },
  cameraHint: { color: Colors.white, fontSize: 14, textAlign: 'center', marginTop: 12 },
  shutterRow: { position: 'absolute', bottom: 40, left: 0, right: 0, alignItems: 'center' },
  shutter: {
    width: 74,
    height: 74,
    borderRadius: 37,
    backgroundColor: Colors.white,
    borderWidth: 5,
    borderColor: Colors.pink,
  },
});

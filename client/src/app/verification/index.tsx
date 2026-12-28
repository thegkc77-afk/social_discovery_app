import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { CheckCircle2, Shield, ShieldAlert } from 'lucide-react-native';
import { Text } from '../../components/ui/AppText';
import Button from '../../components/ui/Button';
import VerificationFrame from '../../components/onboarding/VerificationFrame';
import { Colors } from '../../constants/theme';
import { MAX_SELFIE_ATTEMPTS } from '../../config/faceCheck';
import { getUserCache } from '../../utils/storage';
import { fetchUserProfile } from '../../services/users';
import {
  describeFaceError,
  ensureReference,
  verifySelfie,
} from '../../services/faceVerification';
import { markFaceCheckPassed, type FaceReference } from '../../services/faceReference';

/**
 * Phase order matters: the camera comes first and everything else is arranged
 * around it. Permission is asked for and the preview is put on screen before
 * any model or photo work starts, so a slow or failing face pipeline can never
 * leave him looking at a screen with no camera on it.
 */
type Phase = 'intro' | 'camera' | 'processing' | 'passed' | 'blocked';

export default function FaceCheckScreen() {
  const router = useRouter();
  // Onboarding sends people here on the way to its last step; a signed-in
  // session lands on Explore. Nothing about this screen depends on the badge
  // endpoint: the check itself runs on the phone either way.
  const params = useLocalSearchParams();
  const nextRoute = typeof params.next === 'string' && params.next.startsWith('/')
    ? params.next
    : '/explore';
  const [permission, requestPermission] = useCameraPermissions();
  const [phase, setPhase] = useState<Phase>('intro');
  const [message, setMessage] = useState('');
  const [attempts, setAttempts] = useState(0);
  const [similarity, setSimilarity] = useState<number | null>(null);
  const [enrolling, setEnrolling] = useState(false);
  const cameraRef = useRef<CameraView | null>(null);
  const reference = useRef<FaceReference | null>(null);
  const busy = useRef(false);

  const finish = useCallback(() => {
    markFaceCheckPassed();
    router.replace(nextRoute as Parameters<typeof router.replace>[0]);
  }, [router, nextRoute]);

  const skip = useCallback(() => {
    markFaceCheckPassed();
    router.replace(nextRoute as Parameters<typeof router.replace>[0]);
  }, [router, nextRoute]);

  /**
   * The main profile photo, from the cached user first and from the profile
   * endpoint if the cache has no photo yet (a fresh login only stores the auth
   * user, which does not always carry the photo list).
   */
  const currentPhotoRef = useCallback(async (): Promise<string> => {
    const cached = await getUserCache();
    const cachedRef: string = cached?.profilePhotos?.[0] || cached?.avatar || '';
    if (cachedRef) return cachedRef;
    const profile = await fetchUserProfile().catch(() => null);
    return profile?.profilePhotos?.[0] || profile?.avatar || '';
  }, []);

  /**
   * Builds the reference embedding from the main profile photo. This runs
   * after the camera is already on screen, so its failures are reported next
   * to the camera instead of replacing it.
   */
  const enrol = useCallback(async (): Promise<FaceReference | null> => {
    if (reference.current) return reference.current;
    setEnrolling(true);
    try {
      const photoRef = await currentPhotoRef();
      if (!photoRef) {
        setMessage('Add a profile photo first, then take the selfie.');
        return null;
      }
      const enrolled = await ensureReference(photoRef);
      reference.current = enrolled;
      setMessage('');
      return enrolled;
    } catch (error) {
      setMessage(describeFaceError(error));
      return null;
    } finally {
      setEnrolling(false);
    }
  }, [currentPhotoRef]);

  /** Permission, then the preview, then the model work in the background. */
  const openCamera = useCallback(async () => {
    setMessage('');
    if (!permission?.granted) {
      const result = await requestPermission();
      if (!result.granted) {
        setMessage('Allow camera access to take the selfie.');
        return;
      }
    }
    setPhase('camera');
    void enrol();
  }, [permission?.granted, requestPermission, enrol]);

  const takeSelfie = async () => {
    if (busy.current || phase !== 'camera' || !cameraRef.current) return;
    busy.current = true;
    setMessage('');
    setPhase('processing');
    try {
      if (!reference.current) {
        const enrolled = await enrol();
        if (!enrolled) {
          // The camera stays up; the message explains what went wrong.
          setPhase('camera');
          return;
        }
      }
      const photo = await cameraRef.current?.takePictureAsync({ quality: 0.8, skipProcessing: false });
      if (!photo?.uri) throw new Error('The camera did not return a photo.');
      const result = await verifySelfie(photo.uri);
      setSimilarity(result.similarity);
      if (result.matched) {
        markFaceCheckPassed();
        setPhase('passed');
        return;
      }
      const used = attempts + 1;
      setAttempts(used);
      if (used >= MAX_SELFIE_ATTEMPTS) {
        setPhase('blocked');
        return;
      }
      setMessage('That does not match your profile photo. Face the camera straight on, in good light, and try again.');
      setPhase('camera');
    } catch (error) {
      const used = attempts + 1;
      setAttempts(used);
      setMessage(describeFaceError(error));
      setPhase(used >= MAX_SELFIE_ATTEMPTS ? 'blocked' : 'camera');
    } finally {
      busy.current = false;
    }
  };

  const backToIntro = () => {
    setMessage('');
    setPhase('intro');
  };

  // The camera stays mounted through processing and through any failure, so the
  // preview never disappears from under him.
  if (phase === 'camera' || phase === 'processing') {
    return (
      <View style={styles.cameraContainer}>
        <VerificationFrame
          stepIndex={0}
          totalSteps={1}
          instruction="Line your face up inside the oval, then take the selfie."
        >
          <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing="front" />
        </VerificationFrame>

        <SafeAreaView style={styles.cameraTop} edges={['top']}>
          <Text style={styles.cameraHint}>Your selfie is checked on this phone and is not uploaded.</Text>
          {enrolling ? <Text style={styles.cameraHint}>Preparing the face check…</Text> : null}
          {message ? (
            <Text accessibilityRole="alert" style={styles.cameraError}>{message}</Text>
          ) : null}
          {message ? (
            <TouchableOpacity onPress={() => { void enrol(); }} style={styles.cameraLink} accessibilityRole="button">
              <Text style={styles.cameraLinkText}>Try again</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity onPress={backToIntro} style={styles.cameraLink} accessibilityRole="button">
            <Text style={styles.cameraLinkText}>Cancel</Text>
          </TouchableOpacity>
        </SafeAreaView>

        {phase === 'processing' ? (
          <View style={styles.processingOverlay} pointerEvents="none">
            <ActivityIndicator size="large" color={Colors.white} />
            <Text style={styles.processingText}>Checking your face</Text>
          </View>
        ) : null}

        <View style={styles.shutterRow}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Take selfie"
            onPress={takeSelfie}
            disabled={phase === 'processing'}
            style={[styles.shutter, phase === 'processing' ? styles.shutterBusy : null]}
          />
          <Text style={styles.attemptsText}>
            {attempts > 0 ? `Attempt ${Math.min(attempts + 1, MAX_SELFIE_ATTEMPTS)} of ${MAX_SELFIE_ATTEMPTS}` : ''}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        {phase === 'passed' ? (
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
        ) : (
          <>
            <Shield size={48} color={Colors.pink} />
            <Text style={styles.title}>Confirm it&apos;s you</Text>
            <Text style={styles.description}>
              Take a selfie so VibeMatch can check it against your profile photo. The match runs on your phone; your
              selfie is never uploaded or saved.
            </Text>
            {message ? <Text accessibilityRole="alert" style={styles.errorText}>{message}</Text> : null}
            <Button title="Take a selfie" onPress={() => { void openCamera(); }} />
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
  title: { fontFamily: 'Playfair', fontSize: 25, fontWeight: '700', color: Colors.text, textAlign: 'center' },
  description: { fontSize: 16, color: Colors.textSecondary, textAlign: 'center', lineHeight: 22 },
  errorText: { fontSize: 15, color: Colors.darkPink, textAlign: 'center', fontWeight: '600' },
  linkButton: { paddingVertical: 10 },
  linkText: { fontSize: 15, fontWeight: '600', color: Colors.pink },
  debug: { fontSize: 12, color: Colors.textMuted },
  cameraContainer: { flex: 1, backgroundColor: Colors.text },
  cameraTop: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center', paddingHorizontal: 24 },
  cameraHint: { color: Colors.white, fontSize: 14, textAlign: 'center', marginTop: 12 },
  cameraError: { color: Colors.white, fontSize: 14, textAlign: 'center', fontWeight: '600', marginTop: 10 },
  cameraLink: { paddingVertical: 6 },
  cameraLinkText: { color: Colors.white, fontSize: 15, fontWeight: '700', textDecorationLine: 'underline' },
  processingOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
  },
  processingText: { color: Colors.white, fontSize: 16, fontWeight: '700' },
  shutterRow: { position: 'absolute', bottom: 132, left: 0, right: 0, alignItems: 'center', gap: 10 },
  shutter: {
    width: 74,
    height: 74,
    borderRadius: 37,
    backgroundColor: Colors.white,
    borderWidth: 5,
    borderColor: Colors.pink,
  },
  shutterBusy: { opacity: 0.5 },
  attemptsText: { color: Colors.white, fontSize: 13, fontWeight: '600' },
});

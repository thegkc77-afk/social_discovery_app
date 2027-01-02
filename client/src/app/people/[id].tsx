import React, { useCallback, useState } from 'react';
import {
  View, StyleSheet, ScrollView, Pressable, ActivityIndicator, Dimensions, Alert, Platform,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../../components/ui/AppText';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowLeft, Heart, MapPin, MessageCircle, Sparkles } from 'lucide-react-native';
import ProfileImage from '../../components/ui/ProfileImage';
import VerifiedBadge from '../../components/ui/VerifiedBadge';
import { Colors, Gradients } from '../../constants/theme';
import { D, R, T, cardShadow } from '../../constants/design';
import { PersonProfile, fetchPersonProfile, removeLike, sendLike } from '../../services/likes';
import { useAppResumeRefresh } from '../../hooks/use-app-resume';

const { width } = Dimensions.get('window');

export default function PersonProfileScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const userId = typeof params.id === 'string' ? params.id : '';
  const [profile, setProfile] = useState<PersonProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [photoIndex, setPhotoIndex] = useState(0);
  // The action row is pinned to the bottom, and Android runs edge to edge, so
  // it has to clear the navigation bar or gesture area itself.
  const insets = useSafeAreaInsets();

  const load = useCallback(async () => {
    if (!userId) { setError('That profile is no longer available.'); setLoading(false); return; }
    setError('');
    try {
      setProfile(await fetchPersonProfile(userId));
      setPhotoIndex(0);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That profile is no longer available.');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  // Back from a locked screen or a dead connection: fetch the profile again.
  useAppResumeRefresh(() => { void load(); });

  // Tapping a profile you already liked removes the like.
  const unlike = async () => {
    if (!profile || busy || !profile.liked) return;
    setBusy(true);
    const previous = profile;
    setProfile({ ...profile, liked: false });
    try {
      await removeLike(profile.id);
    } catch (e) {
      setProfile(previous);
      const detail = e instanceof Error ? e.message : 'Could not remove your like.';
      if (Platform.OS === 'web') window.alert(detail);
      else Alert.alert('Like not removed', detail);
    } finally {
      setBusy(false);
    }
  };

  const likeBack = async () => {
    if (!profile || busy || profile.liked) return;
    setBusy(true);
    try {
      const result = await sendLike(profile.id);
      if (result.matched && result.matchId) {
        router.replace({
          pathname: '/match',
          params: {
            matchId: result.matchId,
            userId: profile.id,
            topic: profile.vibes?.[0] || 'General',
            name: profile.name,
            avatar: profile.avatar || profile.photos?.[0] || '',
          },
        });
        return;
      }
      setProfile({ ...profile, liked: true });
    } catch (e) {
      const detail = e instanceof Error ? e.message : 'Could not send your like.';
      if (Platform.OS === 'web') window.alert(detail);
      else Alert.alert('Like not sent', detail);
    } finally {
      setBusy(false);
    }
  };

  const photos = profile?.photos?.length ? profile.photos : profile?.avatar ? [profile.avatar] : [];

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.backBtn} accessibilityLabel="Go back">
          <ArrowLeft size={22} color={D.ink} />
        </Pressable>
        <Text style={styles.headerTitle}>{profile?.name || 'Profile'}</Text>
        <View style={{ width: 40 }} />
      </View>

      {loading ? (
        <View style={styles.center}><ActivityIndicator color={D.pink} /></View>
      ) : error || !profile ? (
        <View style={styles.center}>
          <Text style={styles.errorTitle}>Profile unavailable</Text>
          <Text style={styles.errorBody}>{error || 'That profile is no longer available.'}</Text>
        </View>
      ) : (
        <>
          <ScrollView contentContainerStyle={styles.scroll}>
            <View style={styles.galleryWrap}>
              <ScrollView
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                style={styles.gallery}
                onScroll={(event) => {
                  const next = Math.round(event.nativeEvent.contentOffset.x / width);
                  if (next !== photoIndex && next >= 0 && next < photos.length) setPhotoIndex(next);
                }}
                scrollEventThrottle={16}
              >
                {photos.length ? photos.map((photo, index) => (
                  <ProfileImage key={index} uri={photo} style={styles.galleryImage} resizeMode="cover" />
                )) : (
                  <LinearGradient colors={Gradients.avatar} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.galleryImage} />
                )}
              </ScrollView>
              {photos.length > 1 ? (
                <>
                  <View style={styles.galleryDots} pointerEvents="none">
                    {photos.map((_, index) => (
                      <View key={index} style={[styles.galleryDot, index === photoIndex && styles.galleryDotActive]} />
                    ))}
                  </View>
                  <View style={styles.galleryCounter} pointerEvents="none">
                    <Text style={styles.galleryCounterText}>{photoIndex + 1}/{photos.length}</Text>
                  </View>
                </>
              ) : null}
            </View>

            <View style={styles.body}>
              <View style={styles.nameRow}>
                <Text style={styles.name} numberOfLines={1}>
                  {profile.name}
                  {profile.age ? <Text style={styles.age}>, {profile.age}</Text> : null}
                </Text>
                {profile.verified ? <VerifiedBadge size={18} /> : null}
              </View>

              <View style={styles.locationRow}>
                <MapPin size={15} color={D.pink} />
                <Text style={styles.locationText}>{profile.distance ? `${profile.distance} away` : 'Location unavailable'}</Text>
              </View>

              {profile.likedYou && !profile.liked ? (
                <View style={styles.noteRow}>
                  <Heart size={14} color={D.pink} fill={D.pink} />
                  <Text style={styles.noteText}>They liked you. Like back to match.</Text>
                </View>
              ) : null}

              {profile.bio ? (
                <View style={styles.sectionBox}>
                  <Text style={styles.sectionHeading}>About</Text>
                  <Text style={styles.bio}>{profile.bio}</Text>
                </View>
              ) : null}

              {profile.prompts?.length ? (
                <View style={styles.sectionBox}>
                  <Text style={styles.sectionHeading}>Prompts</Text>
                  {profile.prompts.map((prompt) => (
                    <View key={prompt.promptKey} style={styles.promptRow}>
                      <Text style={styles.promptQuestion}>{prompt.promptKey}</Text>
                      <Text style={styles.promptAnswer}>{prompt.answer}</Text>
                    </View>
                  ))}
                </View>
              ) : null}

              {profile.connectionIntents?.length ? (
                <View style={styles.sectionBox}>
                  <Text style={styles.sectionHeading}>Looking For</Text>
                  <View style={styles.chipRow}>
                    {profile.connectionIntents.map((intent) => (
                      <View key={intent} style={styles.intentChip}>
                        <Heart size={13} color={D.pink} fill={D.pink} />
                        <Text style={styles.intentChipText}>{intent}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {profile.vibes?.length ? (
                <View style={styles.sectionBox}>
                  <Text style={styles.sectionHeading}>Vibes & Interests</Text>
                  <View style={styles.chipRow}>
                    {profile.vibes.map((vibe) => (
                      <View key={vibe} style={styles.vibeChip}>
                        <Sparkles size={13} color={Colors.purple} />
                        <Text style={styles.vibeChipText}>{vibe}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}
            </View>
          </ScrollView>

          <View style={[styles.actions, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
            {profile.matchId ? (
              <Pressable
                style={[styles.primaryBtn, { backgroundColor: D.pink }]}
                onPress={() => router.push({
                  pathname: '/chats/[id]',
                  params: { id: profile.id, topic: profile.topic || 'General', matchId: profile.matchId as string },
                })}
              >
                <MessageCircle size={18} color="#FFFFFF" />
                <Text style={styles.primaryBtnText}>Message</Text>
              </Pressable>
            ) : (
              <Pressable
                style={[styles.primaryBtn, profile.liked && styles.primaryBtnLiked]}
                onPress={() => { void (profile.liked ? unlike() : likeBack()); }}
                disabled={busy}
              >
                {busy ? (
                  <ActivityIndicator color={profile.liked ? D.pink : '#FFFFFF'} />
                ) : (
                  <>
                    <Heart
                      size={18}
                      color={profile.liked ? D.pink : '#FFFFFF'}
                      fill={profile.liked ? D.pink : '#FFFFFF'}
                    />
                    <Text style={[styles.primaryBtnText, profile.liked && { color: D.pink }]}>
                      {profile.liked ? 'Liked' : 'Like back'}
                    </Text>
                  </>
                )}
              </Pressable>
            )}
          </View>
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: D.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10,
  },
  backBtn: {
    width: 40, height: 40, borderRadius: R.pill, backgroundColor: D.surface, alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth, borderColor: D.line, ...cardShadow,
  },
  headerTitle: { ...T.screenTitle, fontSize: 18 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 6 },
  errorTitle: { fontSize: 16, fontWeight: '700', color: D.ink },
  errorBody: { fontSize: 13, lineHeight: 18, color: D.muted, textAlign: 'center' },
  scroll: { paddingBottom: 110 },
  galleryWrap: { width, height: 420 },
  gallery: { width, height: 420 },
  galleryImage: { width, height: 420 },
  galleryDots: {
    position: 'absolute', bottom: 12, left: 0, right: 0,
    flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6,
  },
  galleryDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.55)' },
  galleryDotActive: { width: 18, backgroundColor: '#FFFFFF' },
  galleryCounter: {
    position: 'absolute', top: 12, right: 12, paddingHorizontal: 10, paddingVertical: 4,
    borderRadius: R.pill, backgroundColor: 'rgba(26,17,25,0.55)',
  },
  galleryCounterText: { fontSize: 12, fontWeight: '600', color: '#FFFFFF' },
  body: { paddingHorizontal: 16, paddingTop: 16, gap: 14 },
  nameRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  name: { ...T.display, flexShrink: 1 },
  promptRow: { marginTop: 10 },
  promptQuestion: { ...T.caption, color: D.muted, marginBottom: 3 },
  promptAnswer: { fontSize: 14.5, lineHeight: 20, color: D.ink },
  age: { fontFamily: 'Playfair', fontSize: 22, fontWeight: '600', color: D.ink2 },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  locationText: { fontSize: 13, color: D.muted },
  noteRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: R.md,
    backgroundColor: D.pink50, borderWidth: StyleSheet.hairlineWidth, borderColor: D.pink100,
  },
  noteText: { fontSize: 13, fontWeight: '600', color: D.pink600 },
  sectionBox: { backgroundColor: D.surface, borderRadius: R.lg, padding: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: D.line },
  sectionHeading: { fontSize: 12, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase', color: D.muted, marginBottom: 8 },
  bio: { fontSize: 14, lineHeight: 20, color: D.ink2 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  intentChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: R.pill, backgroundColor: D.pink50,
  },
  intentChipText: { fontSize: 12.5, fontWeight: '600', color: D.pink600 },
  vibeChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: R.pill, backgroundColor: D.bg, borderWidth: StyleSheet.hairlineWidth, borderColor: D.line,
  },
  vibeChipText: { fontSize: 12.5, fontWeight: '500', color: D.ink2 },
  actions: {
    position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24,
    backgroundColor: D.surface, borderTopWidth: StyleSheet.hairlineWidth, borderColor: D.line,
  },
  primaryBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: D.ink, paddingVertical: 15, borderRadius: R.pill,
  },
  primaryBtnLiked: { backgroundColor: D.pink50, borderWidth: 1.5, borderColor: D.pink100 },
  primaryBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});

import React, { useState, useEffect } from 'react';
import { View, StyleSheet, Animated, Platform, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from '../components/ui/AppText';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Colors, Gradients } from '../constants/theme';
import Avatar from '../components/ui/Avatar';
import { Sparkles, ArrowLeft, Heart } from 'lucide-react-native';
import { findVibeMatch, fetchDiscoveryFeed } from '../services/matching';
import { fetchPersonProfile } from '../services/likes';
import { User } from '../data/mockData';
import { getUserCache } from '../utils/storage';
import { getLocationName } from '../utils/location';

import { acknowledgeTalkNowMatch, cancelTalkNowSession, getTalkNowStatus } from '../services/talkNow';
import { connectSocket, getSocket } from '../services/socket';
import { safeBack, useSafeHardwareBack } from '../utils/navigation';

type MatchCard = { name: string; age: number | null; photo: string; distance: string };

/** One person on the match screen: photo, name, age, and which side they are. */
function MatchPerson({ name, age, photo, caption }: { name: string; age: number | null; photo: string; caption: string }) {
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
  return (
    <View style={styles.personColumn}>
      <View style={styles.personRing}>
        {photo ? (
          <Avatar source={photo} size={120} />
        ) : (
          <View style={styles.personInitial}>
            <Text style={styles.personInitialText}>{initial}</Text>
          </View>
        )}
      </View>
      <Text style={styles.personName} numberOfLines={1}>{name || 'Someone'}{age ? `, ${age}` : ''}</Text>
      <Text style={styles.personCaption}>{caption}</Text>
    </View>
  );
}

export default function MatchScreen() {
  const router = useRouter();
  useSafeHardwareBack(router, '/talk-now');
  const params = useLocalSearchParams();
  const topic = (params.topic as string) || 'Gaming';

  const matchId = (params.matchId as string) || '';
  const matchedUserIdParam = (params.userId as string) || '';
  const [currentMatchId, setCurrentMatchId] = useState(matchId);

  const [status, setStatus] = useState<'searching' | 'matched' | 'expired'>(matchId ? 'matched' : 'searching');
  // A Talk Now match opens the conversation by itself, the same way a like-match
  // does: the point of the search is the conversation, not a screen about it.
  const [autoOpenChat, setAutoOpenChat] = useState(false);
  const [expiresAt, setExpiresAt] = useState<string>((params.expiresAt as string) || '');
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  const [matchedUser, setMatchedUser] = useState<User | null>(null);
  // Both sides of the match, as they are shown on this screen.
  const [myCard, setMyCard] = useState<MatchCard>({ name: '', age: null, photo: '', distance: '' });
  const [partnerCard, setPartnerCard] = useState<MatchCard | null>(null);

  useEffect(() => {
    getUserCache().then((cached) => {
      if (!cached) return;
      setMyCard({
        name: cached.name || '',
        age: typeof cached.age === 'number' ? cached.age : null,
        photo: cached.avatar || (cached.profilePhotos && cached.profilePhotos[0]) || '',
        distance: '',
      });
    });
  }, []);

  useEffect(() => {
    if (!matchId || !matchedUserIdParam) return;
    let active = true;
    const nameParam = (params.name as string) || '';
    const avatarParam = (params.avatar as string) || '';
    // The like response only carries the id, so the name and photo come from
    // the person's own profile. Searching the discovery feed for them missed
    // the new match and left this screen showing "Vibe Match Partner" over an
    // empty avatar.
    if (nameParam || avatarParam) {
      setPartnerCard({ name: nameParam, age: null, photo: avatarParam, distance: '' });
    }
    fetchPersonProfile(matchedUserIdParam)
      .then((person) => {
        if (!active) return;
        const photo = (person.photos && person.photos[0]) || person.avatar || avatarParam || '';
        setPartnerCard({
          name: person.name || nameParam || 'Your match',
          age: typeof person.age === 'number' ? person.age : null,
          photo,
          distance: person.distance || '',
        });
        setMatchedUser({
          id: person.id,
          name: person.name || nameParam || 'Your match',
          age: person.age ?? 0,
          bio: person.bio || '',
          avatar: photo,
          distance: person.distance || '',
          location: '',
          online: false,
          vibes: person.vibes || [],
          likes: 0,
          commentsCount: 0,
          hasLiked: false,
          verificationStatus: person.verified ? 'verified' : 'unverified',
          verified: person.verified,
          messages: [],
        } as User);
      })
      .catch(() => {
        if (!active) return;
        // Their profile could not be read: keep the id so the chat still opens.
        setPartnerCard((current) => current || { name: nameParam, age: null, photo: avatarParam, distance: '' });
        setMatchedUser((current) => current || ({ id: matchedUserIdParam, name: nameParam, avatar: avatarParam } as User));
      });
    return () => { active = false; };
  }, [matchId, matchedUserIdParam, params.name, params.avatar]);

  // Animation values
  const [radarScale1] = useState(() => new Animated.Value(0.5));
  const [radarOpacity1] = useState(() => new Animated.Value(0.8));
  const [radarScale2] = useState(() => new Animated.Value(0.5));
  const [radarOpacity2] = useState(() => new Animated.Value(0.8));

  const [matchedOpacity] = useState(() => new Animated.Value(0));
  const [matchedScale] = useState(() => new Animated.Value(0.9));

  useEffect(() => {
    let animations: Animated.CompositeAnimation[] = [];

    if (status === 'matched') {
      Animated.parallel([
        Animated.timing(matchedOpacity, {
          toValue: 1,
          duration: 600,
          useNativeDriver: true,
        }),
        Animated.spring(matchedScale, {
          toValue: 1,
          friction: 8,
          tension: 40,
          useNativeDriver: true,
        }),
      ]).start();
    } else {
      const a1 = Animated.loop(
        Animated.parallel([
          Animated.timing(radarScale1, {
            toValue: 2.2,
            duration: 1800,
            useNativeDriver: true,
          }),
          Animated.timing(radarOpacity1, {
            toValue: 0,
            duration: 1800,
            useNativeDriver: true,
          }),
        ])
      );

      const a2 = Animated.loop(
        Animated.sequence([
          Animated.delay(900),
          Animated.parallel([
            Animated.timing(radarScale2, {
              toValue: 2.2,
              duration: 1800,
              useNativeDriver: true,
            }),
            Animated.timing(radarOpacity2, {
              toValue: 0,
              duration: 1800,
              useNativeDriver: true,
            }),
          ]),
        ])
      );

      animations = [a1, a2];
      animations.forEach((a) => a.start());

      const setupSocketMatch = async () => {
        const socket = await connectSocket();
        if (socket) {
          socket.on('talk:matched', (data: any) => {
            if (data?.matchId) {
              setCurrentMatchId(data.matchId);
              setMatchedUser({
                id: data.userId || 'partner',
                name: data.name || 'Vibe Match Partner',
                age: data.age || 0,
                bio: data.bio || `Matched on ${topic}!`,
                avatar: data.avatar || '',
                distance: data.distance || 'Distance unavailable',
                location: getLocationName(data.location),
                online: true,
                vibes: [topic],
                likes: 0,
                commentsCount: 0,
                hasLiked: false,
                verificationStatus: 'unverified',
                verified: false,
                messages: []
              });
              setStatus('matched');
            }
          });
        }

        const result = await findVibeMatch('me', topic);
        if (result) {
          setTimeout(() => {
            setMatchedUser(result);
            setStatus('matched');
          }, 1200);
        }
      };

      setupSocketMatch();
    }

    return () => {
      animations.forEach((a) => a.stop());
      const socket = getSocket();
      if (socket) {
        socket.off('match:found');
        socket.off('talk:matched');
      }
    };
  }, [matchId, matchedUserIdParam, status, topic, radarScale1, radarOpacity1, radarScale2, radarOpacity2, matchedOpacity, matchedScale]);

  // A socket is not attached in production, so the waiting screen asks the
  // server directly: this is how a later match appears, and how the screen
  // stops spinning once the 15 minutes are gone.
  useEffect(() => {
    if (status !== 'searching') return;
    let cancelled = false;

    const poll = async () => {
      try {
        const result = await getTalkNowStatus();
        if (cancelled || !result?.success) return;
        const data = result.data;
        if (data?.matched) {
          // Show the person before acknowledging. The ack is bookkeeping, and
          // waiting for it put a whole round trip between the match existing on
          // the server and the screen opening. If the ack fails the next poll
          // would repeat it, and the poll stops as soon as the status changes.
          setCurrentMatchId(data.matched.matchId);
          setMatchedUser({
            id: data.matched.userId,
            name: data.matched.name,
            age: 0,
            bio: `Matched on ${data.matched.topic}!`,
            avatar: data.matched.avatar,
            distance: data.matched.distance,
            location: '',
            online: false,
            vibes: [data.matched.topic],
            likes: 0,
            commentsCount: 0,
            hasLiked: false,
            verificationStatus: data.matched.verified ? 'verified' : 'unverified',
            verified: data.matched.verified,
            messages: [],
          } as User);
          setStatus('matched');
          setAutoOpenChat(true);
          void acknowledgeTalkNowMatch();
          return;
        }
        if (data?.searching && data.session?.expiresAt) setExpiresAt(data.session.expiresAt);
        if (!data?.searching) setStatus('expired');
      } catch {
        // A missed poll is not a failure; the next one retries.
      }
    };

    void poll();
    // 1.5s while a search is running: this interval is the whole delay between
    // somebody joining the same topic and this screen opening the chat, and a
    // person watching the radar reads four seconds as "it did not work". The
    // poll stops completely once the status is no longer 'searching', so a
    // matched or idle screen costs nothing.
    const timer = setInterval(() => { void poll(); }, 1500);
    return () => { cancelled = true; clearInterval(timer); };
  }, [status]);

  // Countdown for the search window; when it reaches zero the search is over.
  useEffect(() => {
    if (status !== 'searching') return;
    const tick = () => {
      if (!expiresAt) return;
      const left = Math.round((Date.parse(expiresAt) - Date.now()) / 1000);
      setSecondsLeft(Math.max(0, left));
      if (left <= 0) setStatus('expired');
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [status, expiresAt]);

  const handleStartChat = () => {
    const targetId = matchedUser?.id || matchedUserIdParam || 'partner';
    router.replace({
      pathname: '/chats/[id]',
      params: { id: targetId, topic, matchId: currentMatchId || matchId },
    });
  };

  // A match opens the conversation by itself after a short beat. The
  // celebration is worth a moment, but it must not be the thing standing
  // between two people and their first message. A like-match arrives here with
  // both ids; a Talk Now match arrives from the poll and arms `autoOpenChat`.
  const likeMatch = Boolean(matchId && matchedUserIdParam);
  const openChatDirectly = likeMatch || autoOpenChat;
  useEffect(() => {
    if (!openChatDirectly || status !== 'matched') return;
    const timer = setTimeout(() => handleStartChat(), 1500);
    return () => clearTimeout(timer);
    // handleStartChat reads the match from state when it runs, so the effect
    // only restarts when the screen changes state, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openChatDirectly, status]);

  const datingMatch = likeMatch;
  const partnerName = partnerCard?.name || matchedUser?.name || 'your match';
  // A dating match has no shared-interest data on this screen, so the chips
  // only appear for the Talk Now flow, which is built around a topic.
  const sharedInterests = datingMatch
    ? []
    : [topic, ...((matchedUser?.vibes || []).filter((v) => v.toLowerCase() !== topic.toLowerCase()))].slice(0, 3);
  const rawDistance = (partnerCard?.distance || matchedUser?.distance || '').trim();
  const distanceLabel = rawDistance && /\d/.test(rawDistance)
    ? rawDistance.replace(/\s*away$/i, '')
    : '';

  return (
    <SafeAreaView style={styles.container} edges={['top','bottom']}>
      {status === 'matched' && (
        <LinearGradient
          colors={Gradients.brand}
          start={{ x: 0.1, y: 0 }}
          end={{ x: 0.9, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      )}
      {status === 'expired' ? (
        <View style={styles.searchingContent}>
          <View style={styles.radarContainer}>
            <View style={styles.radarCenter}>
              <Sparkles size={36} color={Colors.textMuted} />
            </View>
          </View>
          <View style={styles.textSection}>
            <Text style={styles.searchTitle}>No one joined in time</Text>
            <Text style={styles.searchSubtitle}>
              Nobody was free to talk about {topic} in the last 15 minutes. Try again, or pick another topic.
            </Text>
          </View>
          <View style={styles.expiredActions}>
            <TouchableOpacity
              style={styles.expiredPrimary}
              onPress={() => router.replace('/talk-now')}
              activeOpacity={0.85}
            >
              <Text style={styles.expiredPrimaryText}>Search again</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.expiredSecondary}
              onPress={() => safeBack(router, '/talk-now')}
              activeOpacity={0.7}
            >
              <Text style={styles.expiredSecondaryText}>Back</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : status === 'searching' ? (
        <View style={styles.searchingContent}>
          <TouchableOpacity onPress={() => { void cancelTalkNowSession(); safeBack(router, '/talk-now'); }} style={styles.backButton}>
            <ArrowLeft size={22} color={Colors.text} />
          </TouchableOpacity>

          {/* Radar Circles */}
          <View style={styles.radarContainer}>
            <Animated.View
              style={[
                styles.radarCircle,
                { transform: [{ scale: radarScale1 }], opacity: radarOpacity1 },
              ]}
            />
            <Animated.View
              style={[
                styles.radarCircle,
                { transform: [{ scale: radarScale2 }], opacity: radarOpacity2 },
              ]}
            />
            <View style={styles.radarCenter}>
              <Sparkles size={36} color={Colors.white} fill={Colors.white} />
            </View>
          </View>

          <View style={styles.textSection}>
            <Text style={styles.searchTitle}>Finding your vibe...</Text>
            <Text style={styles.searchSubtitle}>Looking for people who want to talk about {topic}</Text>
            {secondsLeft > 0 ? (
              <Text style={styles.searchCountdown}>
                {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')} left
              </Text>
            ) : null}
          </View>
        </View>
      ) : (
        <Animated.View style={[styles.matchedContent, { opacity: matchedOpacity, transform: [{ scale: matchedScale }] }]}>
          <Text style={styles.congratsTitle}>{datingMatch ? "It's a match!" : 'You found a vibe!'}</Text>
          <Text style={styles.congratsSubtitle}>
            {datingMatch
              ? `${myCard.name || 'You'} and ${partnerName} liked each other`
              : `You and ${partnerName} both love ${topic.toLowerCase()}`}
          </Text>

          {/* Both people, side by side, with the match mark between them */}
          <View style={styles.matchRow}>
            <MatchPerson name={myCard.name || 'You'} age={myCard.age} photo={myCard.photo} caption="You" />
            <View style={styles.heartBadge}>
              <Heart size={22} color={Colors.pink} fill={Colors.pink} />
            </View>
            <MatchPerson name={partnerName} age={partnerCard?.age ?? null} photo={partnerCard?.photo || ''} caption={datingMatch ? 'Match' : 'Partner'} />
          </View>

          {sharedInterests.length > 0 ? (
            <View style={styles.interestCard}>
              <Text style={styles.interestCardLabel}>{datingMatch ? 'YOU BOTH LIKE' : 'SHARED INTERESTS'}</Text>
              <View style={styles.chipRow}>
                {sharedInterests.map((v) => (
                  <View key={v} style={styles.chip}>
                    <Text style={styles.chipText}>{v}</Text>
                  </View>
                ))}
              </View>
              {distanceLabel ? <Text style={styles.matchMeta}>{distanceLabel}</Text> : null}
            </View>
          ) : distanceLabel ? (
            <Text style={styles.matchMeta}>{distanceLabel}</Text>
          ) : null}

          {/* Action CTAs */}
          <View style={styles.actions}>
            <TouchableOpacity onPress={handleStartChat} style={styles.chatBtn} activeOpacity={0.85}>
              <Text style={styles.chatBtnText}>Start chat</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => router.replace('/talk-now')} style={styles.laterBtn} activeOpacity={0.6}>
              <Text style={styles.laterBtnText}>Maybe later</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  searchCountdown: { fontSize: 12.5, fontWeight: '600', color: Colors.textMuted, marginTop: 8 },
  expiredActions: { width: '100%', paddingHorizontal: 32, gap: 10, marginTop: 28 },
  expiredPrimary: {
    backgroundColor: Colors.pink, paddingVertical: 15, borderRadius: 999, alignItems: 'center',
  },
  expiredPrimaryText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  expiredSecondary: { paddingVertical: 12, alignItems: 'center' },
  expiredSecondaryText: { color: Colors.textMuted, fontSize: 14, fontWeight: '600' },
  searchingContent: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    position: 'relative',
  },
  backButton: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 20 : 10,
    left: 20,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  radarContainer: {
    width: 200,
    height: 200,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    marginBottom: 40,
  },
  radarCircle: {
    position: 'absolute',
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: 'rgba(244, 95, 122, 0.18)',
  },
  radarCenter: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: Colors.pink,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: Colors.pink,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 6,
    zIndex: 10,
  },
  textSection: {
    alignItems: 'center',
    marginTop: 10,
  },
  searchTitle: {
    fontFamily: 'Playfair',
    fontSize: 24,
    fontWeight: '800',
    color: Colors.text,
    marginBottom: 8,
  },
  searchSubtitle: {
    fontSize: 14,
    color: Colors.textSecondary,
    fontWeight: '500',
    textAlign: 'center',
  },
  matchedContent: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingHorizontal: 22,
    paddingTop: 72,
  },
  congratsTitle: {
    fontFamily: 'Playfair',
    fontSize: 34,
    fontWeight: '800',
    color: '#FFFFFF',
    textAlign: 'center',
    marginBottom: 8,
    letterSpacing: -0.5,
  },
  congratsSubtitle: {
    fontSize: 16,
    color: 'rgba(255,255,255,0.92)',
    fontWeight: '500',
    textAlign: 'center',
    marginBottom: 36,
  },
  avatarsRow: {
    width: 290,
    height: 190,
    marginBottom: 30,
  },
  avatarRing: {
    position: 'absolute',
    width: 140,
    height: 140,
    borderRadius: 70,
    borderWidth: 4,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarLeft: { left: 0, top: 0 },
  avatarRight: { right: 0, top: 48 },
  matchRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'center',
    width: '100%',
    marginBottom: 24,
  },
  personColumn: { alignItems: 'center', width: 130 },
  personRing: {
    width: 124,
    height: 124,
    borderRadius: 62,
    borderWidth: 4,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
  },
  personInitial: {
    width: 116,
    height: 116,
    borderRadius: 58,
    backgroundColor: 'rgba(255,255,255,0.34)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  personInitialText: { color: '#FFFFFF', fontSize: 44, fontWeight: '800' },
  personName: { marginTop: 10, color: '#FFFFFF', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  personCaption: {
    marginTop: 2,
    color: 'rgba(255,255,255,0.82)',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  heartBadge: {
    marginTop: 42,
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#7A0F40',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 6,
  },
  interestCard: {
    width: '100%',
    backgroundColor: Colors.white,
    borderRadius: 26,
    padding: 22,
  },
  interestCardLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.darkPink,
    letterSpacing: 1.2,
    marginBottom: 12,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  chip: {
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: Colors.border,
    backgroundColor: Colors.white,
  },
  chipText: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.darkPink,
  },
  matchMeta: {
    fontSize: 15,
    color: Colors.textSecondary,
    fontWeight: '500',
  },
  matchBio: {
    fontSize: 13,
    color: Colors.textSecondary,
    fontWeight: '500',
    fontStyle: 'italic',
    marginTop: 10,
  },
  actions: {
    position: 'absolute',
    bottom: 40,
    left: 22,
    right: 22,
    alignItems: 'center',
    gap: 10,
  },
  chatBtn: {
    width: '100%',
    height: 58,
    borderRadius: 29,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatBtnText: {
    color: Colors.darkPink,
    fontSize: 18,
    fontWeight: '800',
  },
  laterBtn: {
    height: 48,
    justifyContent: 'center',
    alignItems: 'center',
  },
  laterBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
});

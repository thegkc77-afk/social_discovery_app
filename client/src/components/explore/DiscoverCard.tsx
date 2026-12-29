import React, { useCallback, useRef } from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import Animated, {
  Easing, runOnJS, useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { Heart, X } from 'lucide-react-native';
import { Text } from '../ui/AppText';
import ProfileImage from '../ui/ProfileImage';
import { Colors, Gradients } from '../../constants/theme';
import { D, R, T, cardShadow, photoShadow } from '../../constants/design';
import type { User } from '../../data/mockData';

/**
 * One person in Explore, and in the search results.
 *
 * A tap on the heart pops a like bubble on the card, and a tap on the cross
 * throws the card off the side before it leaves the list. Both run on the UI
 * thread through Reanimated and finish well inside 400ms, and neither one holds
 * up the card below: the like is confirmed by the Liked badge once the server
 * answers, and a pass only removes the card when its throw has finished.
 */

const LIKE_IN_MS = 120;
const LIKE_HOLD_MS = 110;
const LIKE_OUT_MS = 140;
const PASS_MS = 260;

interface DiscoverCardProps {
  user: User;
  liked: boolean;
  liking: boolean;
  onOpen: () => void;
  onLike: () => void;
  onPass: () => void;
  onTalkNow: () => void;
}

export default function DiscoverCard({ user, liked, liking, onOpen, onLike, onPass, onTalkNow }: DiscoverCardProps) {
  const passProgress = useSharedValue(0);
  const likeProgress = useSharedValue(0);
  const passStarted = useRef(false);
  const likeStarted = useRef(false);

  const displayPhoto = (user.profilePhotos && user.profilePhotos[0]) || user.avatar;
  const primaryVibe = user.vibes && user.vibes.length > 0 ? user.vibes[0] : 'General';
  const distanceLabel = user.distance || 'Distance unavailable';

  const throwAway = useCallback(() => {
    if (passStarted.current) return;
    passStarted.current = true;
    passProgress.value = withTiming(1, { duration: PASS_MS, easing: Easing.in(Easing.cubic) }, (finished) => {
      if (finished) runOnJS(onPass)();
    });
  }, [onPass, passProgress]);

  const popLike = useCallback(() => {
    // A card on its way out is not liked: the throw already decided its fate.
    if (passStarted.current || liked || liking || likeStarted.current) return;
    likeStarted.current = true;
    likeProgress.value = withSequence(
      withTiming(1, { duration: LIKE_IN_MS, easing: Easing.out(Easing.quad) }),
      withDelay(LIKE_HOLD_MS, withTiming(0, { duration: LIKE_OUT_MS, easing: Easing.in(Easing.quad) })),
    );
    onLike();
    // A like that fails is reported by the caller; this only re-arms the tap.
    setTimeout(() => { likeStarted.current = false; }, LIKE_IN_MS + LIKE_HOLD_MS + LIKE_OUT_MS);
  }, [liked, liking, likeProgress, onLike]);

  const cardStyle = useAnimatedStyle(() => ({
    opacity: 1 - passProgress.value,
    transform: [
      { translateX: passProgress.value * 460 },
      { rotate: `${passProgress.value * 12}deg` },
      { scale: 1 - passProgress.value * 0.06 },
    ],
  }));

  const likeStyle = useAnimatedStyle(() => ({
    opacity: likeProgress.value,
    transform: [{ scale: 0.55 + likeProgress.value * 0.55 }],
  }));

  return (
    <Animated.View style={cardStyle}>
      <TouchableOpacity style={styles.profileCard} activeOpacity={0.92} onPress={onOpen}>
        <View style={styles.cardImageContainer}>
          {displayPhoto ? (
            <ProfileImage uri={displayPhoto} style={styles.cardImage} resizeMode="cover" />
          ) : (
            <LinearGradient
              colors={Gradients.avatar}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.cardImageFallback}
            />
          )}

          {/* Top badges */}
          <View style={styles.cardTopRow}>
            {user.online ? (
              <View style={styles.onlineBadge}>
                <View style={styles.onlineDot} />
                <Text style={styles.onlineText}>Online</Text>
              </View>
            ) : (
              <View />
            )}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {liked ? (
                <View style={styles.likedBadge}>
                  <Heart size={12} color={D.pink} fill={D.pink} />
                  <Text style={styles.likedBadgeText}>Liked</Text>
                </View>
              ) : null}
              <View style={styles.distanceBadge}>
                <Text style={styles.distanceText}>{distanceLabel}</Text>
              </View>
            </View>
          </View>

          {/* The like bubble: it rises over the photo and fades out on its own. */}
          <Animated.View pointerEvents="none" style={[styles.likePop, likeStyle]}>
            <Heart size={96} color={D.pink} fill={D.pink} />
          </Animated.View>

          {/* Dark gradient + name */}
          <LinearGradient
            colors={['rgba(26,17,25,0)', 'rgba(26,17,25,0.86)']}
            style={styles.cardInfoOverlay}
          >
            <View style={styles.nameRow}>
              <Text style={styles.userName} numberOfLines={1}>{user.name}</Text>
              {user.age > 0 && <Text style={styles.userAge}>, {user.age}</Text>}
              {user.verificationStatus === 'verified' && (
                <Text style={styles.verifiedTick}>  ✓</Text>
              )}
            </View>

            {user.bio ? (
              <Text style={styles.userBio} numberOfLines={2}>
                {user.bio}
              </Text>
            ) : null}

            <View style={styles.vibesContainer}>
              {(user.vibes || []).slice(0, 3).map((vibe, idx) => (
                <View key={idx} style={styles.vibeBadge}>
                  <Text style={styles.vibeBadgeText}>{vibe}</Text>
                </View>
              ))}
            </View>
          </LinearGradient>
        </View>
      </TouchableOpacity>

      {/* Action row */}
      <View style={styles.cardActionRow}>
        <TouchableOpacity
          style={styles.passBtn}
          onPress={throwAway}
          activeOpacity={0.8}
          accessibilityLabel="Pass on this person"
        >
          <X size={26} color={Colors.textSecondary} strokeWidth={2.5} />
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.heartBtn, liked && styles.heartBtnLiked]}
          onPress={popLike}
          activeOpacity={0.8}
          accessibilityLabel={liked ? 'Liked' : 'Like this person'}
        >
          {liked ? (
            <View style={[StyleSheet.absoluteFill, styles.heartBtnLikedFill]} />
          ) : (
            <LinearGradient
              colors={Gradients.brand}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
          )}
          <View style={{ zIndex: 2 }}>
            <Heart
              size={32}
              color={liked ? D.pink : Colors.white}
              fill={liked ? D.pink : Colors.white}
            />
          </View>
        </TouchableOpacity>

        <TouchableOpacity style={styles.talkNowBtn} onPress={onTalkNow} activeOpacity={0.8}>
          <Text style={styles.talkNowText}>Talk</Text>
        </TouchableOpacity>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  profileCard: { borderRadius: R.xl, overflow: 'hidden', backgroundColor: D.surface, ...photoShadow },
  cardImageContainer: { width: '100%', height: 460, position: 'relative', backgroundColor: D.pink50 },
  cardImage: { width: '100%', height: '100%' },
  cardImageFallback: { width: '100%', height: '100%', backgroundColor: D.pink50, alignItems: 'center', justifyContent: 'center' },
  cardTopRow: {
    position: 'absolute', top: 14, left: 14, right: 14, flexDirection: 'row',
    justifyContent: 'space-between', alignItems: 'center', zIndex: 2,
  },
  onlineBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 11, paddingVertical: 6,
    borderRadius: R.pill, backgroundColor: 'rgba(26,17,25,0.55)',
  },
  onlineDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: D.green },
  onlineText: { fontSize: 12.5, fontWeight: '600', color: '#FFFFFF' },
  distanceBadge: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: R.pill, backgroundColor: D.surface },
  distanceText: { fontSize: 12.5, fontWeight: '600', color: D.ink },
  likedBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6,
    borderRadius: R.pill, backgroundColor: D.pink50,
  },
  likedBadgeText: { fontSize: 12, fontWeight: '700', color: D.pink600 },
  likePop: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center', justifyContent: 'center', zIndex: 3,
  },
  cardInfoOverlay: { position: 'absolute', bottom: 0, left: 0, right: 0, paddingHorizontal: 18, paddingTop: 90, paddingBottom: 18 },
  nameRow: { flexDirection: 'row', alignItems: 'baseline' },
  userName: { ...T.display, color: '#FFFFFF', flexShrink: 1 },
  userAge: { fontFamily: 'Playfair', fontSize: 25, lineHeight: 30, fontWeight: '600', letterSpacing: -0.55, color: 'rgba(255,255,255,0.92)' },
  verifiedTick: { fontSize: 18, fontWeight: '700', color: '#FFFFFF' },
  userBio: { fontSize: 14, lineHeight: 20, color: 'rgba(255,255,255,0.9)', marginTop: 4 },
  vibesContainer: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  vibeBadge: {
    paddingHorizontal: 12, paddingVertical: 5, borderRadius: R.pill,
    backgroundColor: 'rgba(255,255,255,0.18)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.32)',
  },
  vibeBadgeText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '500' },
  cardActionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14, marginTop: 16, paddingHorizontal: 16 },
  passBtn: {
    width: 54, height: 54, borderRadius: R.pill, backgroundColor: D.surface,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth, borderColor: D.line, ...cardShadow,
  },
  heartBtn: { width: 72, height: 72, borderRadius: R.pill, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  heartBtnLiked: { borderWidth: 2, borderColor: D.pink100 },
  heartBtnLikedFill: { backgroundColor: D.pink50 },
  talkNowBtn: {
    height: 54, minWidth: 104, paddingHorizontal: 26, borderRadius: R.pill, backgroundColor: D.surface,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: D.pink100,
  },
  talkNowText: { color: D.pink600, fontWeight: '700', fontSize: 15.5 },
});

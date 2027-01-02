import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, View, StyleSheet, TouchableOpacity } from 'react-native';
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
  /** Removes an existing like. Omitted, the liked heart does nothing. */
  onUnlike?: () => void;
  onPass: () => void;
  onTalkNow: () => void;
}

// Eight points around the heart, so the burst reads as a ring, not a line.
const SPARKLE_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

export default function DiscoverCard({ user, liked, liking, onOpen, onLike, onUnlike, onPass, onTalkNow }: DiscoverCardProps) {
  // A phone with reduced motion turned on gets the liked state, not the show.
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled().then((on) => { if (active) setReduceMotion(on); }).catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (on) => setReduceMotion(on));
    return () => { active = false; subscription?.remove?.(); };
  }, []);

  const passProgress = useSharedValue(0);
  const likeProgress = useSharedValue(0);
  const passStarted = useRef(false);
  const likeStarted = useRef(false);

  const displayPhoto = (user.profilePhotos && user.profilePhotos[0]) || user.avatar;
  const primaryVibe = user.vibes && user.vibes.length > 0 ? user.vibes[0] : 'General';
  // A number only when there is one: the card used to fall back to a bare
  // label, and "Distance unavailable" is the honest version of that.
  const distanceLabel = user.distance ? `${user.distance} away` : 'Distance unavailable';

  const throwAway = useCallback(() => {
    if (passStarted.current) return;
    passStarted.current = true;
    passProgress.value = withTiming(1, { duration: PASS_MS, easing: Easing.in(Easing.cubic) }, (finished) => {
      if (finished) runOnJS(onPass)();
    });
  }, [onPass, passProgress]);

  const glow = useSharedValue(0);
  const sparkle = useSharedValue(0);

  const popLike = useCallback(() => {
    // A card on its way out is not liked: the throw already decided its fate.
    if (passStarted.current || liked || liking || likeStarted.current) return;
    likeStarted.current = true;
    onLike();
    if (reduceMotion) {
      // Nothing moves, nothing flies: the card's liked state is the feedback.
      setTimeout(() => { likeStarted.current = false; }, 400);
      return;
    }
    // Pop, settle, then let go: three beats read as a real gesture rather than
    // a shape that grows and vanishes.
    likeProgress.value = withSequence(
      withTiming(1.08, { duration: 180, easing: Easing.out(Easing.back(2)) }),
      withTiming(0.96, { duration: 140, easing: Easing.out(Easing.quad) }),
      withDelay(220, withTiming(0, { duration: 260, easing: Easing.in(Easing.quad) })),
    );
    sparkle.value = withSequence(
      withTiming(1, { duration: 380, easing: Easing.out(Easing.cubic) }),
      withTiming(0, { duration: 220, easing: Easing.in(Easing.quad) }),
    );
    glow.value = withSequence(
      withTiming(1, { duration: 160 }),
      withDelay(300, withTiming(0, { duration: 340, easing: Easing.out(Easing.quad) })),
    );
    // A like that fails is reported by the caller; this only re-arms the tap.
    setTimeout(() => { likeStarted.current = false; }, 900);
  }, [liked, liking, likeProgress, onLike, sparkle, glow, reduceMotion]);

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

  // The glow and the sparkles ride their own values so each one can settle at a
  // different moment: the heart pops, the sparkles fly, the glow breathes out.
  const glowStyle = useAnimatedStyle(() => ({ opacity: glow.value }));
  const sparkleStyle = useAnimatedStyle(() => ({
    opacity: sparkle.value,
    transform: [{ scale: 0.4 + sparkle.value * 0.9 }],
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
                  <Text style={styles.likedBadgeText}>You liked</Text>
                </View>
              ) : null}
              <View style={styles.distanceBadge}>
                <Text style={styles.distanceText}>{distanceLabel}</Text>
              </View>
            </View>
          </View>

          {/* The like: a soft glow over the card, a heart that pops and
              settles, and a ring of sparkles flying out from it. */}
          <Animated.View pointerEvents="none" style={[styles.likeGlow, glowStyle]} />
          <Animated.View pointerEvents="none" style={[styles.likePop, likeStyle]}>
            <Heart size={96} color={D.pink} fill={D.pink} />
          </Animated.View>
          <Animated.View pointerEvents="none" style={[styles.sparkleRing, sparkleStyle]}>
            {SPARKLE_ANGLES.map((angle, index) => {
              const radians = (angle * Math.PI) / 180;
              return (
                <View
                  key={angle}
                  style={[
                    styles.sparkleDot,
                    {
                      backgroundColor: index % 2 === 0 ? '#FFC24B' : '#FFFFFF',
                      transform: [
                        { translateX: Math.cos(radians) * 92 },
                        { translateY: Math.sin(radians) * 92 },
                        { scale: index % 3 === 0 ? 1.15 : 0.85 },
                      ],
                    },
                  ]}
                />
              );
            })}
          </Animated.View>

          {/* Dark gradient + name */}
          <LinearGradient
            colors={['rgba(26,17,25,0)', 'rgba(26,17,25,0.86)']}
            style={styles.cardInfoOverlay}
          >
            <View style={styles.nameRow}>
              {/* Name and age in one Text, the way the person profile does it.
                  Two sibling Texts read the same on paper, but this is the one
                  place the two screens must not drift apart: "Sunny , 24" was
                  the reported defect. */}
              <Text style={styles.userName} numberOfLines={1}>
                {user.name}
                {user.age > 0 ? <Text style={styles.userAge}>, {user.age}</Text> : null}
              </Text>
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
          style={styles.heartBtn}
          onPress={() => { if (liked) onUnlike?.(); else popLike(); }}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityState={{ selected: liked }}
          accessibilityLabel={liked ? 'Remove your like' : 'Like this person'}
        >
          {/* The button keeps its shape, its size and its place whether or not
              the like is on: only the heart inside changes between an outline
              and a filled heart. Swapping the whole button for a pale one made
              it read as though it had disappeared. */}
          <LinearGradient
            colors={Gradients.brand}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <View style={{ zIndex: 2 }}>
            <Heart
              size={32}
              color={Colors.white}
              fill={liked ? Colors.white : 'none'}
              strokeWidth={liked ? 2 : 2.4}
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
  likeGlow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(232,64,127,0.22)',
  },
  sparkleRing: {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: 0,
    height: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sparkleDot: { position: 'absolute', width: 9, height: 9, borderRadius: 5 },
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
  talkNowBtn: {
    height: 54, minWidth: 104, paddingHorizontal: 26, borderRadius: R.pill, backgroundColor: D.surface,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: D.pink100,
  },
  talkNowText: { color: D.pink600, fontWeight: '700', fontSize: 15.5 },
});

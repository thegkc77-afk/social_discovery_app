import React from 'react';
import { View, StyleSheet, Dimensions, Platform } from 'react-native';
import { Image } from 'expo-image';
import { Text } from '../../components/ui/AppText';
import { LinearGradient } from 'expo-linear-gradient';
import { Heart, Coffee } from 'lucide-react-native';
import { Gradients } from '../../constants/theme';

const { width } = Dimensions.get('window');

// Candid portraits bundled with the app: both are people caught mid-laugh in
// daylight, not studio headshots, so the cards read like real profiles.
const CARD_PHOTOS = {
  aanya: require('../../../assets/images/intro-aanya.jpg'),
  rohan: require('../../../assets/images/intro-rohan.jpg'),
};

export function FindVibeArt() {
  return (
    <LinearGradient
      colors={Gradients.brandSoft}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.artBox}
    >
      <View style={styles.glow} />
      {/* Back card */}
      <View style={[styles.profileCard, styles.cardBack]}>
        <Image source={CARD_PHOTOS.aanya} style={styles.cardPhoto} contentFit="cover" transition={0} />
        <View style={styles.cardLabel}>
          <Text style={styles.cardName}>Aanya, 22</Text>
          <Text style={styles.cardMeta}>1.2 km away</Text>
        </View>
      </View>
      {/* Front card */}
      <View style={[styles.profileCard, styles.cardFront]}>
        <Image source={CARD_PHOTOS.rohan} style={styles.cardPhoto} contentFit="cover" transition={0} />
        <View style={styles.cardBadge}>
          <Heart size={12} color="#E8407F" fill="#E8407F" strokeWidth={2} />
        </View>
        <View style={styles.cardLabel}>
          <Text style={styles.cardName}>Rohan, 24</Text>
          <Text style={styles.cardMeta}>Music · Travel</Text>
        </View>
      </View>
      <View style={styles.centerPill}>
        <Coffee size={15} color="#E8407F" strokeWidth={2.4} />
        <Text style={styles.pillText}>You both love chai</Text>
      </View>
    </LinearGradient>
  );
}

export function FindVibeSlide() {
  return (
    <View style={styles.slide}>
      <FindVibeArt />

      <View style={styles.textSection}>
        <Text style={styles.titleBlack}>Find people who</Text>
        <Text style={styles.titlePink}>match your vibe.</Text>

        <Text style={styles.description}>
          {'Meet people nearby who like\nwhat you like.'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  slide: {
    width,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingBottom: 20,
    alignItems: 'center',
    // Web puts each carousel child in a stretched wrapper; without this the
    // slide keeps its content height and cannot centre itself.
    ...Platform.select({ web: { height: '100%' } }),
  },
  artBox: {
    width: '100%',
    height: 344,
    borderRadius: 32,
    overflow: 'hidden',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#C2286A',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.22,
    shadowRadius: 26,
    elevation: 12,
  },
  glow: {
    position: 'absolute',
    top: -60,
    right: -60,
    width: 200,
    height: 200,
    borderRadius: 100,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  profileCard: {
    position: 'absolute',
    width: 132,
    height: 172,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.9)',
    shadowColor: '#5E0B30',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.34,
    shadowRadius: 18,
    elevation: 14,
  },
  cardBack: {
    left: 30,
    top: 22,
    transform: [{ rotate: '-8deg' }],
  },
  cardFront: {
    right: 26,
    top: 58,
    transform: [{ rotate: '7deg' }],
  },
  cardPhoto: {
    flex: 1,
    width: '100%',
    backgroundColor: '#FBC3D6',
  },
  cardBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#5E0B30',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.28,
    shadowRadius: 6,
    elevation: 6,
  },
  cardLabel: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: '#FFFFFF',
  },
  cardName: {
    fontSize: 14,
    fontWeight: '800',
    color: '#2A1020',
  },
  cardMeta: {
    fontSize: 12,
    fontWeight: '600',
    color: '#E8407F',
    marginTop: 2,
  },
  centerPill: {
    position: 'absolute',
    bottom: 24,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#FFFFFF',
    paddingVertical: 11,
    paddingHorizontal: 18,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(232,64,127,0.14)',
    shadowColor: '#5E0B30',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.28,
    shadowRadius: 14,
    elevation: 10,
  },
  pillText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#E8407F',
  },

  // Text Section
  textSection: {
    alignItems: 'center',
    marginTop: 26,
    paddingHorizontal: 16,
  },
  titleBlack: {
    fontSize: 32,
    fontWeight: '800',
    color: '#2A1020',
    textAlign: 'center',
    letterSpacing: -0.6,
    lineHeight: 40,
  },
  titlePink: {
    fontSize: 34,
    fontWeight: '900',
    color: '#2A1020',
    textAlign: 'center',
    letterSpacing: -0.6,
    lineHeight: 40,
    marginTop: 1,
  },
  description: {
    fontSize: 16,
    color: '#64748B',
    fontWeight: '400',
    textAlign: 'center',
    marginTop: 14,
    lineHeight: 24,
  },
});

export default FindVibeSlide;

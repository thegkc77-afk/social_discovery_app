import ProfileImage from '../../components/ui/ProfileImage';
import React, { useState, useCallback, useEffect, useRef } from 'react';
import { View, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, RefreshControl, Dimensions, Modal, Platform, Alert } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text, TextInput } from '../../components/ui/AppText';
import { useRouter, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Colors, Gradients } from '../../constants/theme';
import { D, R, T, cardShadow, photoShadow } from '../../constants/design';
import { getUserCache } from '../../utils/storage';
import { getLocationName, formatLocationName } from '../../utils/location';
import BottomNavBar from '../../components/ui/BottomNavBar';
import VerifiedBadge from '../../components/ui/VerifiedBadge';
import {
  MapPin,
  Sparkles,
  Zap,
  Heart,
  X,
  UserX,
  Search,
  Flag,
} from 'lucide-react-native';
import { fetchDiscoverySnapshot, fetchIntentOptions, searchPeople } from '../../services/matching';
import { fetchUnreadNotificationCount, removeLike, sendLike } from '../../services/likes';
import { User } from '../../data/mockData';
import { blockUser } from '../../services/chat';
import ReportSheet from '../../components/ReportSheet';
import DiscoverCard from '../../components/explore/DiscoverCard';
import { useAppResumeRefresh } from '../../hooks/use-app-resume';
import { refreshStoredLocation } from '../../services/live-location';

const { width } = Dimensions.get('window');

export default function DiscoverScreen() {
  const router = useRouter();
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeFilter, setActiveFilter] = useState('');
  const [activeMood, setActiveMood] = useState('');
  const [intentOptions, setIntentOptions] = useState<{ id: string; name: string }[]>([]);
  const [moods, setMoods] = useState<string[]>([]);
  const discoveryRequest = useRef(0);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [detailModalVisible, setDetailModalVisible] = useState(false);
  const [myLocation, setMyLocation] = useState('');
  const [reportingUser, setReportingUser] = useState<User | null>(null);
  // Android runs edge to edge, so the profile modal's pinned action row has to
  // clear the navigation bar or gesture area itself.
  const insets = useSafeAreaInsets();

  const [locationRequired, setLocationRequired] = useState(false);
  const [feedError, setFeedError] = useState('');
  // Likes live here so a card flips to "Liked" the moment the server accepts it.
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [likingId, setLikingId] = useState('');
  const [unreadLikes, setUnreadLikes] = useState(0);
  // Cards he has already answered in this session, liked or passed. The server
  // keeps returning a liked profile (it only flags the like), so the feed has
  // to remember locally which people have had their answer.
  const dismissed = useRef(new Set<string>());
  const loadFeed = useCallback(async () => {
    const requestId = ++discoveryRequest.current;
    setFeedError('');
    // Keep the saved coordinate current so other people's distances are right
    // even when this phone is not the one being measured. Fire and forget.
    void refreshStoredLocation();
    try {
      const [result, cached, options] = await Promise.all([
        fetchDiscoverySnapshot(30, activeFilter || undefined, activeMood || undefined),
        getUserCache(), fetchIntentOptions().catch(() => null),
      ]);
      if (requestId !== discoveryRequest.current) return;
      setUsers(result.users.filter((user) => !dismissed.current.has(user.id)));
      setLikedIds(new Set(result.users.filter((user) => user.liked).map((user) => user.id)));
      setMoods(result.moods);
      if (options) setIntentOptions(options);
      setLocationRequired(result.locationRequired);
      setMyLocation(result.locationRequired ? '' : getLocationName(cached?.location));
    } catch (error) {
      if (requestId !== discoveryRequest.current) return;
      setFeedError(error instanceof Error ? error.message : 'Unable to load nearby profiles.');
      setUsers([]);
    } finally {
      if (requestId === discoveryRequest.current) { setLoading(false); setRefreshing(false); }
    }
  }, [activeFilter, activeMood]);

  useFocusEffect(useCallback(() => { void loadFeed(); return () => { ++discoveryRequest.current; }; }, [loadFeed]));

  // Back from a locked screen or a dead connection: fetch again and let the
  // socket reconnect instead of leaving the feed as it was until a tap.
  useAppResumeRefresh(() => { void loadFeed(); });

  // The badge on the header heart: likes and matches the person has not opened yet.
  useFocusEffect(useCallback(() => {
    let active = true;
    const refresh = () => {
      fetchUnreadNotificationCount()
        .then((count) => { if (active) setUnreadLikes(count); })
        .catch(() => undefined);
    };
    refresh();
    // While the app is open the badge has to move on its own; a like can land
    // at any moment. One cheap count request every 20 seconds.
    const timer = setInterval(refresh, 20_000);
    return () => { active = false; clearInterval(timer); };
  }, []));
  const openLocation = () => router.push({ pathname: '/onboarding/manual-location', params: { returnTo: 'explore' } });

  const handleRefresh = () => {
    setRefreshing(true);
    loadFeed();
  };

  const filteredUsers = users;

  const handleOpenProfile = (user: User) => {
    setSelectedUser(user);
    setDetailModalVisible(true);
  };

  const handleStartTalkNow = (topic?: string) => {
    setDetailModalVisible(false);
    router.push({
      pathname: '/talk-now',
      params: { initialTopic: topic || 'General' },
    });
  };

  // The heart is a like now, not an open chat. A mutual like is what makes the
  // match, and the chat opens from there.
  // Search lives in the header: the icon opens a field, the field asks the
  // server for people by name or by vibe, and the results reuse the same card.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<User[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const searchSeq = useRef(0);

  useEffect(() => {
    const query = searchQuery.trim();
    if (!searchOpen || query.length < 2) {
      setSearchResults([]);
      setSearching(false);
      setSearchError('');
      return;
    }
    const seq = ++searchSeq.current;
    setSearching(true);
    setSearchError('');
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const found = await searchPeople(query);
          if (searchSeq.current === seq) setSearchResults(found);
        } catch (error) {
          if (searchSeq.current === seq) {
            setSearchResults([]);
            setSearchError(error instanceof Error ? error.message : 'Could not search right now.');
          }
        } finally {
          if (searchSeq.current === seq) setSearching(false);
        }
      })();
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, searchOpen]);

  const likeInFlight = useRef(new Set<string>());

  /**
   * Take an answered card out of the feed once its animation has played. A
   * like used to leave the same profile on screen with a filled heart, so the
   * feed never moved on; now it does, and the like state still shows for the
   * moment the card is leaving.
   */
  const dismissAfterAnimation = (userId: string) => {
    dismissed.current.add(userId);
    setTimeout(() => {
      setUsers((prev) => prev.filter((item) => item.id !== userId));
      setSearchResults((prev) => prev.filter((item) => item.id !== userId));
    }, 700);
  };

  const handleLike = async (user: User) => {
    if (likeInFlight.current.has(user.id) || likedIds.has(user.id)) return;
    likeInFlight.current.add(user.id);
    setLikingId(user.id);
    try {
      const result = await sendLike(user.id);
      setLikedIds((prev) => new Set(prev).add(user.id));
      if (result.matched && result.matchId) {
        setDetailModalVisible(false);
        const sharedTopic = user.vibes && user.vibes.length > 0 ? user.vibes[0] : 'General';
        router.push({
          pathname: '/match',
          params: {
            matchId: result.matchId,
            userId: user.id,
            topic: sharedTopic,
            // The match screen shows both people straight away instead of
            // waiting for a second fetch to fill in the name and photo.
            name: user.name,
            avatar: user.avatar || '',
          },
        });
        return;
      }
      // A one-way like leaves the feed: the next person comes up.
      dismissAfterAnimation(user.id);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Could not send your like.';
      if (Platform.OS === 'web') window.alert(detail);
      else Alert.alert('Like not sent', detail);
    } finally {
      likeInFlight.current.delete(user.id);
      setLikingId('');
    }
  };

  // The heart is a toggle. A second tap removes the like: optimistic, so the
  // card flips back at once, and put back the way it was if the request fails.
  // The card itself stays where it is; only the X removes a card.
  const handleUnlike = async (user: User) => {
    if (likeInFlight.current.has(user.id) || !likedIds.has(user.id)) return;
    likeInFlight.current.add(user.id);
    const previous = new Set(likedIds);
    setLikedIds((prev) => {
      const next = new Set(prev);
      next.delete(user.id);
      return next;
    });
    try {
      await removeLike(user.id);
    } catch (error) {
      setLikedIds(previous);
      const detail = error instanceof Error ? error.message : 'Could not remove your like.';
      if (Platform.OS === 'web') window.alert(detail);
      else Alert.alert('Like not removed', detail);
    } finally {
      likeInFlight.current.delete(user.id);
    }
  };

  // Local-only "pass": hides the card for this session. No request is sent; it can reappear after a refresh.
  const handlePass = (userId: string) => {
    dismissed.current.add(userId);
    setUsers((prev) => prev.filter((u) => u.id !== userId));
  };

  const handleBlockUser = (userId: string) => {
    const message = 'Block this user? You will no longer see each other in Explore or chat.';
    const confirmBlock = async () => {
      try {
        await blockUser(userId);
        setUsers((prev) => prev.filter((u) => u.id !== userId));
        setDetailModalVisible(false);
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Try again.';
        if (Platform.OS === 'web') window.alert(detail);
        else Alert.alert('Could not block user', detail);
      }
    };
    if (Platform.OS === 'web') {
      if (window.confirm(message)) void confirmBlock();
    } else {
      Alert.alert('Block User', message, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Block', style: 'destructive', onPress: confirmBlock },
      ]);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerSubtitle}>Near you</Text>
          <TouchableOpacity style={styles.locationRow} activeOpacity={0.7} onPress={openLocation}>
            <Text style={styles.locationTitle}>{myLocation || 'Set location'}</Text>
            <Text style={styles.locationCaret}>▾</Text>
          </TouchableOpacity>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={styles.settingsBtn}
            onPress={() => router.push('/activity')}
            activeOpacity={0.8}
            accessibilityLabel={unreadLikes > 0 ? `Likes and matches, ${unreadLikes} new` : 'Likes and matches'}
          >
            <Heart size={20} color={D.ink} />
            {unreadLikes > 0 ? (
              <View style={styles.headerBadge}>
                <Text style={styles.headerBadgeText}>{unreadLikes > 9 ? '9+' : String(unreadLikes)}</Text>
              </View>
            ) : null}
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.settingsBtn}
            onPress={() => setSearchOpen((open) => !open)}
            activeOpacity={0.8}
            accessibilityLabel={searchOpen ? 'Close search' : 'Search people'}
          >
            {searchOpen ? <X size={20} color={D.ink} /> : <Search size={20} color={D.ink} />}
          </TouchableOpacity>
        </View>
      </View>

      {/* Search field */}
      {searchOpen ? (
        <View style={styles.searchRow}>
          <View style={styles.searchField}>
            <Search size={16} color={D.muted2} />
            <TextInput
              style={styles.searchInput}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search people by name or vibe"
              placeholderTextColor={D.muted2}
              autoFocus
              maxLength={60}
              returnKeyType="search"
              accessibilityLabel="Search people by name or vibe"
            />
            {searchQuery.length > 0 ? (
              <TouchableOpacity onPress={() => setSearchQuery('')} accessibilityLabel="Clear search">
                <X size={16} color={D.muted2} />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Filter Tabs */}
      <View style={styles.filterSection}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterScroll}>
          {[{ id: '', name: 'All' }, ...intentOptions].map((tab) => {
            const isActive = activeFilter === tab.id;
            return (
              <TouchableOpacity
                key={tab.id}
                style={[styles.filterChip, isActive && styles.filterChipActive]}
                onPress={() => setActiveFilter(tab.id)}
                activeOpacity={0.7}
              >
                <Text style={[styles.filterChipText, isActive && styles.filterChipTextActive]}>{tab.name}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {moods.length > 0 || activeMood ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.filterScroll}>
          {['', ...new Set([...moods, ...(activeMood ? [activeMood] : [])])].map((mood) => (
            <TouchableOpacity key={mood || 'any'} style={[styles.filterChip, activeMood === mood && styles.filterChipMoodActive]} onPress={() => setActiveMood(mood)}>
              {activeMood === mood ? <Zap size={13} color={D.pink600} strokeWidth={2.4} /> : null}
              <Text style={[styles.filterChipText, activeMood === mood && styles.filterChipMoodText]}>{mood || 'Any Talk Now mood'}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      ) : null}

      {/* Search results */}
      {searchOpen ? (
        searchQuery.trim().length < 2 ? (
          <View style={styles.centerContainer}>
            <Text style={styles.loadingText}>Type a name or a vibe to search.</Text>
          </View>
        ) : searching && searchResults.length === 0 ? (
          <View style={styles.centerContainer}>
            <ActivityIndicator size="large" color={Colors.pink} />
            <Text style={styles.loadingText}>Searching...</Text>
          </View>
        ) : searchError ? (
          <View style={styles.centerContainer}>
            <Text style={styles.emptyTitle}>Search unavailable</Text>
            <Text style={styles.emptySubtitle}>{searchError}</Text>
          </View>
        ) : searchResults.length === 0 ? (
          <View style={styles.centerContainer}>
            <View style={styles.emptyIconCircle}>
              <Search size={36} color={Colors.pink} />
            </View>
            <Text style={styles.emptyTitle}>No one matches "{searchQuery.trim()}"</Text>
            <Text style={styles.emptySubtitle}>Try another name, or a vibe like Music or Cricket.</Text>
          </View>
        ) : (
          <ScrollView style={styles.feedScroll} contentContainerStyle={styles.feedContent} keyboardShouldPersistTaps="handled">
            {searchResults.map((user) => (
              <DiscoverCard
                key={user.id}
                user={user}
                liked={likedIds.has(user.id)}
                liking={likingId === user.id}
                onOpen={() => router.push(`/people/${user.id}`)}
                onLike={() => { void handleLike(user); }}
                onUnlike={() => { void handleUnlike(user); }}
                onPass={() => setSearchResults((prev) => prev.filter((item) => item.id !== user.id))}
                onTalkNow={() => handleStartTalkNow(user.vibes && user.vibes.length > 0 ? user.vibes[0] : 'General')}
              />
            ))}
            <View style={{ height: 100 }} />
          </ScrollView>
        )
      ) : loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={Colors.pink} />
          <Text style={styles.loadingText}>Scanning nearby vibes...</Text>
        </View>
      ) : filteredUsers.length === 0 ? (
        <View style={styles.emptyContainer}>
          <View style={styles.emptyIconCircle}>
            <Sparkles size={40} color={Colors.pink} />
          </View>
          <Text style={styles.emptyTitle}>{locationRequired ? 'Set your location' : feedError ? 'Discovery unavailable' : 'No nearby profiles yet'}</Text>
          <Text style={styles.emptySubtitle}>
            {locationRequired ? 'Choose or update your saved location to see nearby people.' : feedError || 'Try another filter or discovery distance.'}
          </Text>
          <TouchableOpacity
            style={styles.emptyActionBtn}
            onPress={locationRequired ? openLocation : feedError ? handleRefresh : () => router.push('/talk-now')}
            activeOpacity={0.8}
          >
            <Zap size={20} color={Colors.white} fill={Colors.white} />
            <Text style={styles.emptyActionText}>{locationRequired ? "Set location" : feedError ? "Retry" : "Start Talk Now"}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView
          style={styles.feedScroll}
          contentContainerStyle={styles.feedContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={Colors.pink} />}
        >
          {filteredUsers.map((user) => (
            <DiscoverCard
              key={user.id}
              user={user}
              liked={likedIds.has(user.id)}
              liking={likingId === user.id}
              onOpen={() => handleOpenProfile(user)}
              onLike={() => { void handleLike(user); }}
              onUnlike={() => { void handleUnlike(user); }}
              onPass={() => handlePass(user.id)}
              onTalkNow={() => handleStartTalkNow(user.vibes && user.vibes.length > 0 ? user.vibes[0] : 'General')}
            />
          ))}
          <View style={{ height: 100 }} />
        </ScrollView>
      )}

      {/* Detailed Profile Modal */}
      {selectedUser && (
        <Modal
          visible={detailModalVisible}
          animationType="slide"
          transparent={false}
          onRequestClose={() => setDetailModalVisible(false)}
        >
          <SafeAreaView style={styles.modalContainer}>
            <View style={styles.modalHeader}>
              <TouchableOpacity
                onPress={() => setDetailModalVisible(false)}
                style={styles.modalCloseBtn}
                activeOpacity={0.7}
              >
                <X size={24} color={Colors.text} />
              </TouchableOpacity>
              <Text style={styles.modalTitle} numberOfLines={1}>{selectedUser.name}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TouchableOpacity
                  onPress={() => setReportingUser(selectedUser)}
                  style={styles.modalActionBtn}
                  activeOpacity={0.7}
                  accessibilityLabel="Report this profile"
                >
                  <Flag size={19} color={Colors.textMuted} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => handleBlockUser(selectedUser.id)}
                  style={styles.modalActionBtn}
                  activeOpacity={0.7}
                  accessibilityLabel="Block this profile"
                >
                  <UserX size={20} color={Colors.textMuted} />
                </TouchableOpacity>
              </View>
            </View>

            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={[styles.modalScrollContent, { paddingBottom: 100 + insets.bottom }]}
            >
              {/* Photo Carousel */}
              <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false} style={styles.galleryScroll}>
                {(selectedUser.profilePhotos && selectedUser.profilePhotos.length > 0
                  ? selectedUser.profilePhotos
                  : [selectedUser.avatar]
                ).map((photoUrl, idx) => (
                  <ProfileImage key={idx} uri={photoUrl} style={styles.galleryImage} resizeMode="cover" />
                ))}
              </ScrollView>

              {/* Bio & Details */}
              <View style={styles.modalDetails}>
                <View style={styles.modalNameRow}>
                  <Text style={styles.modalName} numberOfLines={1}>
                    {selectedUser.name}
                    {selectedUser.age > 0 ? <Text style={styles.modalAge}>, {selectedUser.age}</Text> : null}
                  </Text>
                  {selectedUser.verificationStatus === 'verified' && <VerifiedBadge size={18} />}
                </View>

                <View style={styles.locationBadgeRow}>
                  <MapPin size={15} color={Colors.pink} />
                  {/* Only what is known: the distance, and the place when there
                      is one. It used to read "1 km • Location unavailable". */}
                  <Text style={styles.locationBadgeText}>
                    {[selectedUser.distance, getLocationName(selectedUser.location)].filter(Boolean).join(' • ') || 'Nearby'}
                  </Text>
                </View>

                {selectedUser.bio && (
                  <View style={styles.sectionBox}>
                    <Text style={styles.sectionHeading}>About</Text>
                    <Text style={styles.bioBody}>{selectedUser.bio}</Text>
                  </View>
                )}

                {/* Intent & Goal */}
                <View style={styles.sectionBox}>
                  <Text style={styles.sectionHeading}>Looking For</Text>
                  <View style={styles.intentsRow}>
                    {(selectedUser.connectionIntents || [selectedUser.intent] || ['Friendship']).map((goal, idx) => (
                      <View key={idx} style={styles.intentChip}>
                        <Heart size={14} color={Colors.pink} fill={Colors.pink} />
                        <Text style={styles.intentChipText}>{goal}</Text>
                      </View>
                    ))}
                  </View>
                </View>

                {/* Vibes & Interests */}
                <View style={styles.sectionBox}>
                  <Text style={styles.sectionHeading}>Vibes & Interests</Text>
                  <View style={styles.vibesGrid}>
                    {(selectedUser.vibes || []).map((vibe, idx) => (
                      <View key={idx} style={styles.vibePill}>
                        <Sparkles size={14} color={Colors.purple} />
                        <Text style={styles.vibePillText}>{vibe}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              </View>
            </ScrollView>

            {/* Modal Bottom Sticky Actions */}
            <View style={[styles.modalStickyActions, { paddingBottom: 16 + insets.bottom }]}>
              <TouchableOpacity
                style={styles.stickyTalkNowBtn}
                onPress={() => handleStartTalkNow(selectedUser.vibes?.[0])}
                activeOpacity={0.8}
              >
                <Zap size={18} color={Colors.white} fill={Colors.white} />
                <Text style={styles.stickyBtnText}>Talk Now</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.stickyChatBtn, likedIds.has(selectedUser.id) && styles.stickyChatBtnLiked]}
                onPress={() => { void (likedIds.has(selectedUser.id) ? handleUnlike(selectedUser) : handleLike(selectedUser)); }}
                activeOpacity={0.8}
              >
                <Heart
                  size={18}
                  color={likedIds.has(selectedUser.id) ? D.pink : Colors.white}
                  fill={likedIds.has(selectedUser.id) ? D.pink : Colors.white}
                />
                <Text style={[styles.stickyBtnText, likedIds.has(selectedUser.id) && { color: D.pink }]}>
                  {likedIds.has(selectedUser.id) ? 'Liked' : 'Like'}
                </Text>
              </TouchableOpacity>
            </View>
          </SafeAreaView>
        </Modal>
      )}

      {reportingUser ? (
        <ReportSheet
          visible={Boolean(reportingUser)}
          onClose={() => setReportingUser(null)}
          targetUserId={reportingUser.id}
          targetName={reportingUser.name}
        />
      ) : null}

      {/* Bottom Navigation */}
      <BottomNavBar />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: D.bg },
  header: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 16, paddingTop: Platform.OS === 'ios' ? 6 : 14, paddingBottom: 12,
  },
  headerSubtitle: { fontSize: 12.5, lineHeight: 16, color: D.muted, fontWeight: '500' },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 1 },
  locationTitle: { ...T.screenTitle },
  locationCaret: { fontSize: 15, color: D.muted2, marginTop: 2 },
  settingsBtn: {
    width: 40, height: 40, borderRadius: R.pill, backgroundColor: D.surface,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth, borderColor: D.line, ...cardShadow,
  },
  searchRow: { paddingHorizontal: 16, paddingBottom: 10 },
  searchField: {
    flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingHorizontal: 14,
    borderRadius: R.pill, backgroundColor: D.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: D.line,
  },
  searchInput: { flex: 1, fontSize: 14.5, color: D.ink, paddingVertical: 0 },
  filterSection: { paddingBottom: 8 },
  filterScroll: { paddingHorizontal: 16, gap: 8 },
  filterChip: {
    height: 32, paddingHorizontal: 16, borderRadius: R.pill, flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: D.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: D.line,
  },
  filterChipActive: { backgroundColor: D.pink, borderColor: D.pink },
  filterChipMoodActive: { backgroundColor: D.pink50, borderColor: D.pink100 },
  filterChipText: { fontSize: 13, lineHeight: 16, fontWeight: '500', color: D.ink2 },
  filterChipTextActive: { color: '#FFFFFF', fontWeight: '600' },
  filterChipMoodText: { color: D.pink600, fontWeight: '600' },
  feedScroll: { flex: 1 },
  feedContent: { paddingHorizontal: 16, paddingTop: 8, gap: 16 },
  profileCard: { borderRadius: R.xl, overflow: 'hidden', backgroundColor: D.surface, ...photoShadow },
  cardImageContainer: { width: '100%', height: 460, position: 'relative', backgroundColor: D.pink50 },
  cardImage: { width: '100%', height: '100%' },
  cardImageFallback: { width: '100%', height: '100%', backgroundColor: D.pink50, alignItems: 'center', justifyContent: 'center' },
  cardTopRow: { position: 'absolute', top: 14, left: 14, right: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', zIndex: 2 },
  onlineBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 11, paddingVertical: 6,
    borderRadius: R.pill, backgroundColor: 'rgba(26,17,25,0.55)',
  },
  onlineDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: D.green },
  onlineText: { fontSize: 12.5, fontWeight: '600', color: '#FFFFFF' },
  distanceBadge: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: R.pill, backgroundColor: D.surface },
  distanceText: { fontSize: 12.5, fontWeight: '600', color: D.ink },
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
  likedBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6,
    borderRadius: R.pill, backgroundColor: D.pink50,
  },
  likedBadgeText: { fontSize: 12, fontWeight: '700', color: D.pink600 },
  headerBadge: {
    position: 'absolute', top: -4, right: -4, minWidth: 18, height: 18, paddingHorizontal: 4,
    borderRadius: 9, backgroundColor: D.pink, alignItems: 'center', justifyContent: 'center',
  },
  headerBadgeText: { color: '#FFFFFF', fontSize: 10.5, fontWeight: '700' },
  talkNowBtn: {
    height: 54, minWidth: 104, paddingHorizontal: 26, borderRadius: R.pill, backgroundColor: D.surface,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: D.pink100,
  },
  talkNowText: { color: D.pink600, fontWeight: '700', fontSize: 15.5 },
  centerContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  loadingText: { marginTop: 12, fontSize: 14, fontWeight: '400', color: D.muted },
  emptyContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  emptyIconCircle: { width: 72, height: 72, borderRadius: R.pill, backgroundColor: D.pink50, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  emptyTitle: { ...T.title, marginBottom: 8, textAlign: 'center' },
  emptySubtitle: { ...T.small, fontSize: 13.5, lineHeight: 20, textAlign: 'center', marginBottom: 24 },
  emptyActionBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: D.pink,
    paddingHorizontal: 22, paddingVertical: 13, borderRadius: R.pill,
  },
  emptyActionText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14.5 },
  modalContainer: { flex: 1, backgroundColor: D.bg },
  modalHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12, backgroundColor: D.surface,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: D.line,
  },
  modalCloseBtn: { padding: 6 },
  modalTitle: { ...T.headline, fontSize: 15, flexShrink: 1 },
  modalActionBtn: { padding: 6 },
  modalScroll: { flex: 1 },
  modalScrollContent: { paddingBottom: 100 },
  galleryScroll: { width: width, height: 380 },
  galleryImage: { width: width, height: 380 },
  modalDetails: { padding: 20 },
  modalNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  modalName: { ...T.title, flexShrink: 1 },  modalAge: { fontSize: 18, fontWeight: '500', color: D.muted },
  locationBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6 },
  locationBadgeText: { ...T.small },
  sectionBox: { marginTop: 20 },
  sectionHeading: { ...T.eyebrow, marginBottom: 10 },
  bioBody: { ...T.body },
  intentsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  intentChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: D.pink50,
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: R.pill,
  },
  intentChipText: { fontSize: 12.5, fontWeight: '600', color: D.pink600 },
  vibesGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  vibePill: {
    flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: D.pink50,
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: R.pill,
  },
  vibePillText: { fontSize: 12.5, fontWeight: '600', color: D.pink600 },
  modalStickyActions: {
    position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: D.surface,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: D.line, flexDirection: 'row', padding: 16, gap: 12,
  },
  stickyTalkNowBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: D.pink, paddingVertical: 14, borderRadius: R.pill,
  },
  stickyChatBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: D.ink, borderWidth: 1.5, borderColor: D.ink, paddingVertical: 14, borderRadius: R.pill,
  },
  stickyChatBtnLiked: { backgroundColor: D.pink50, borderColor: D.pink100 },
  stickyBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14.5 },
});

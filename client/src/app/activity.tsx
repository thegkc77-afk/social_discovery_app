import React, { useCallback, useState } from 'react';
import { View, StyleSheet, FlatList, Pressable, ActivityIndicator, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from '../components/ui/AppText';
import { useRouter, useFocusEffect } from 'expo-router';
import { ArrowLeft, Heart, Sparkles, Zap } from 'lucide-react-native';
import Avatar from '../components/ui/Avatar';
import { D, R, T, cardShadow } from '../constants/design';
import { AppNotification, fetchNotifications, markNotificationsRead } from '../services/likes';

function timeAgo(iso: string): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d ago`;
  return new Date(then).toLocaleDateString();
}

function titleFor(item: AppNotification): string {
  const name = item.actorName || 'Someone nearby';
  if (item.type === 'like') return `${name} liked your profile`;
  if (item.type === 'match') return `It's a match with ${name}`;
  return `Talk Now match with ${name}`;
}

function subtitleFor(item: AppNotification): string {
  if (item.type === 'like') return 'Tap to see their profile and like back';
  if (item.type === 'match') return 'You both liked each other. Say hello.';
  return item.topic ? `You were both free to talk about ${item.topic}` : 'You were both free to talk';
}

export default function ActivityScreen() {
  const router = useRouter();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const result = await fetchNotifications();
      setItems(result.items);
      if (result.unreadCount > 0) {
        await markNotificationsRead();
        const now = new Date().toISOString();
        setItems(result.items.map((item) => (item.readAt ? item : { ...item, readAt: now })));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your likes.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const open = (item: AppNotification) => {
    if (!item.actorId) return;
    if (item.type === 'like') {
      router.push({ pathname: '/people/[id]', params: { id: item.actorId } });
      return;
    }
    if (item.matchId) {
      // A match belongs in the conversation. Opening the celebration first
      // meant a second tap before the first message, every single time.
      if (item.type === 'match') {
        router.push({
          pathname: '/chats/[id]',
          params: { id: item.actorId, matchId: item.matchId, topic: item.topic || 'General' },
        });
        return;
      }
      router.push({
        pathname: '/match',
        params: { matchId: item.matchId, userId: item.actorId, topic: item.topic || 'General' },
      });
    }
  };

  const renderItem = ({ item }: { item: AppNotification }) => {
    const Icon = item.type === 'like' ? Heart : item.type === 'match' ? Sparkles : Zap;
    return (
      <Pressable
        onPress={() => open(item)}
        style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }, !item.readAt && styles.rowUnread]}
      >
        <View>
          <Avatar source={item.actorAvatar || undefined} size={54} />
          <View style={styles.iconBadge}>
            <Icon size={12} color="#FFFFFF" fill={item.type === 'like' ? '#FFFFFF' : undefined} />
          </View>
        </View>
        <View style={styles.rowText}>
          <Text style={styles.rowTitle} numberOfLines={1}>{titleFor(item)}</Text>
          <Text style={styles.rowSubtitle} numberOfLines={2}>{subtitleFor(item)}</Text>
        </View>
        <Text style={styles.rowTime}>{timeAgo(item.createdAt)}</Text>
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.backBtn} accessibilityLabel="Go back">
          <ArrowLeft size={22} color={D.ink} />
        </Pressable>
        <View>
          <Text style={styles.title}>Likes & Matches</Text>
          <Text style={styles.subtitle}>People who liked you, and your new matches.</Text>
        </View>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={D.pink} />
          <Text style={styles.loadingNote}>Loading your likes and matches...</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={styles.emptyTitle}>Could not load likes</Text>
          <Text style={styles.emptyBody}>{error}</Text>
          <Pressable onPress={() => { setLoading(true); void load(); }} style={styles.retryBtn}>
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        </View>
      ) : items.length === 0 ? (
        <View style={styles.center}>
          <View style={styles.emptyIcon}><Heart size={30} color={D.pink} /></View>
          <Text style={styles.emptyTitle}>No likes yet</Text>
          <Text style={styles.emptyBody}>When someone likes your profile, it shows up here.</Text>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} tintColor={D.pink} />
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: D.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },
  backBtn: {
    width: 40, height: 40, borderRadius: R.pill, backgroundColor: D.surface, alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth, borderColor: D.line, ...cardShadow,
  },
  title: { ...T.screenTitle },
  subtitle: { fontSize: 12.5, lineHeight: 16, color: D.muted, marginTop: 2 },
  list: { paddingHorizontal: 16, paddingBottom: 40 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, marginBottom: 10,
    backgroundColor: D.surface, borderRadius: R.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: D.line, ...cardShadow,
  },
  rowUnread: { borderColor: D.pink100 },
  rowText: { flex: 1 },
  rowTitle: { fontSize: 14.5, fontWeight: '700', color: D.ink },
  rowSubtitle: { fontSize: 12.5, lineHeight: 17, color: D.muted, marginTop: 2 },
  rowTime: { fontSize: 11.5, color: D.muted2, marginLeft: 6 },
  iconBadge: {
    position: 'absolute', bottom: -2, right: -2, width: 20, height: 20, borderRadius: 10,
    backgroundColor: D.pink, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: D.surface,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 8 },
  emptyIcon: {
    width: 72, height: 72, borderRadius: R.pill, backgroundColor: D.pink50,
    alignItems: 'center', justifyContent: 'center', marginBottom: 4,
  },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: D.ink },
  loadingNote: { marginTop: 10, fontSize: 12.5, color: D.muted },
  emptyBody: { fontSize: 13, lineHeight: 18, color: D.muted, textAlign: 'center' },
  retryBtn: { marginTop: 10, paddingHorizontal: 20, paddingVertical: 10, borderRadius: R.pill, backgroundColor: D.pink },
  retryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13.5 },
});

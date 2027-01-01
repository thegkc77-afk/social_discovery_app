import React, { useState, useEffect, useCallback } from 'react';
import { View, StyleSheet, FlatList, Pressable, ActivityIndicator, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text, TextInput } from '../../../components/ui/AppText';
import { useRouter, useFocusEffect } from 'expo-router';
import { Colors } from '../../../constants/theme';
import BottomNavBar from '../../../components/ui/BottomNavBar';
import Avatar from '../../../components/ui/Avatar';
import { Search, MessageSquare } from 'lucide-react-native';
import { fetchConversations, ChatConversation } from '../../../services/chat';
import { ensureAuthenticated } from '../../../services/auth';
import { demoChatSummaries, SHOW_DEMO_CHATS } from '../../../data/demoChats';

export default function ChatsIndexScreen() {
  const router = useRouter();
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  // The tab stays mounted, so reading the list once left a new match missing
  // until the app was restarted. It is re-read every time the tab is opened,
  // which is when a match made elsewhere should show up here.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      const loadConversations = async () => {
        try {
          await ensureAuthenticated();
          const data = await fetchConversations();
          if (active) setConversations(data);
        } catch (error) {
          console.error('[ChatsIndex] Error loading conversations:', error);
        } finally {
          if (active) setLoading(false);
        }
      };
      void loadConversations();
      return () => { active = false; };
    }, []),
  );

  const filteredConversations = conversations.filter((c) =>
    c.otherUser?.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  // A chat row shows how long ago the last message landed, and a clock time
  // only for today. Anything unparseable shows nothing at all rather than the
  // words "Invalid Date".
  const formatTime = (value?: string) => {
    if (!value) return '';
    const date = new Date(value);
    const at = date.getTime();
    if (!Number.isFinite(at)) return '';
    const minutes = Math.round((Date.now() - at) / 60_000);
    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    const sameDay = date.toDateString() === new Date().toDateString();
    if (sameDay) return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (hours < 24) return 'Yesterday';
    const days = Math.round(hours / 24);
    if (days < 7) return `${days} d ago`;
    return date.toLocaleDateString();
  };

  // Sample conversations stand in only when the account has none of its own,
  // and they never share the list with real ones.
  const demoChats = !loading && conversations.length === 0 && SHOW_DEMO_CHATS ? demoChatSummaries() : [];

  const renderDemoChat = ({ item }: { item: ReturnType<typeof demoChatSummaries>[number] }) => (
    <Pressable
      onPress={() => router.push({ pathname: '/chats/[id]', params: { id: item.id, topic: item.topic } })}
      style={({ pressed }) => [styles.chatRow, pressed && styles.chatRowPressed]}
    >
      <Avatar size={56} />
      <View style={styles.chatDetails}>
        <View style={styles.chatHeaderRow}>
          <Text style={styles.chatName} numberOfLines={1}>{item.name}</Text>
          <View style={styles.samplePill}><Text style={styles.samplePillText}>Sample</Text></View>
          <Text style={styles.chatTime}>{item.timeLabel}</Text>
        </View>
        <View style={styles.chatMsgRow}>
          <Text style={styles.chatMsgText} numberOfLines={1}>{item.lastMessage}</Text>
        </View>
      </View>
    </Pressable>
  );

  const renderChatItem = ({ item }: { item: ChatConversation }) => {
    const user = item.otherUser;

    return (
      <Pressable
        onPress={() => router.push(`/chats/${item.id}`)}
        style={({ pressed }) => [styles.chatRow, pressed && styles.chatRowPressed]}
      >
        {/* Presence is not tracked by the API yet, so no online dot is claimed. */}
        <Pressable
          onPress={() => user?.id && router.push(`/people/${user.id}`)}
          accessibilityRole="button"
          accessibilityLabel={user?.name ? `Open ${user.name}'s profile` : 'Open profile'}
          hitSlop={4}
        >
          <Avatar source={user?.avatar || undefined} size={56} />
        </Pressable>
        <View style={styles.chatDetails}>
          <View style={styles.chatHeaderRow}>
            <Text style={styles.chatName} numberOfLines={1}>{user?.name || 'VibeMatch User'}</Text>
            <Text style={styles.chatTime}>
              {formatTime(item.lastMessageTime || item.updatedAt)}
            </Text>
          </View>
          <View style={styles.chatMsgRow}>
            <Text style={styles.chatMsgText} numberOfLines={1}>
              {(typeof item.lastMessage === 'object' ? item.lastMessage?.content : item.lastMessage) || 'Say hello to start the conversation! 👋'}
            </Text>
          </View>
        </View>
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.title}>Your Chats</Text>
        <Text style={styles.subtitle}>
          Continue the conversations that started from a vibe.
        </Text>
      </View>

      {/* Search Bar */}
      {conversations.length > 0 && (
        <View style={styles.searchSection}>
          <Search size={18} color={Colors.textSecondary} style={styles.searchIcon} />
          <TextInput
            placeholder="Search conversations"
            placeholderTextColor={Colors.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            style={styles.searchInput}
          />
        </View>
      )}

      {/* Loading State */}
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={Colors.pink} />
        </View>
      ) : filteredConversations.length > 0 ? (
        <FlatList
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          data={filteredConversations}
          keyExtractor={(item) => item.id}
          renderItem={renderChatItem}
          contentContainerStyle={styles.listContent}
        />
      ) : demoChats.length > 0 ? (
        <FlatList
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          data={demoChats}
          keyExtractor={(item) => item.id}
          renderItem={renderDemoChat}
          contentContainerStyle={styles.listContent}
        />
      ) : (
        <View style={styles.emptyContainer}>
          <View style={styles.emptyIconCircle}>
            <MessageSquare size={36} color={Colors.pink} />
          </View>
          <Text style={styles.emptyTitle}>No conversations yet</Text>
          <Text style={styles.emptyDescription}>
            Like someone in Explore, and the chat opens here as soon as they like you back.
          </Text>
          <Pressable onPress={() => router.push('/explore')} style={styles.emptyAction} accessibilityRole="button">
            <Text style={styles.emptyActionText}>Go to Explore</Text>
          </Pressable>
        </View>
      )}

      {/* Sticky Navigation Overlay */}
      <BottomNavBar />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 16,
    backgroundColor: Colors.white,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  title: {
    fontFamily: 'Playfair',
    fontSize: 28,
    fontWeight: '800',
    color: Colors.text,
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 14,
    color: Colors.textSecondary,
    fontWeight: '500',
    lineHeight: 18,
  },
  searchSection: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.veryLightPink,
    borderWidth: 1,
    borderColor: Colors.lightPink,
    borderRadius: 14,
    height: 44,
    marginHorizontal: 20,
    marginTop: 16,
    marginBottom: 12,
    paddingHorizontal: 12,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    color: Colors.text,
    fontSize: 14,
    fontWeight: '500',
    height: '100%',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  listContent: {
    paddingBottom: 100,
  },
  chatRow: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
    backgroundColor: Colors.white,
    alignItems: 'center',
  },
  chatRowPressed: {
    backgroundColor: Colors.veryLightPink,
  },
  chatDetails: {
    flex: 1,
    marginLeft: 14,
  },
  chatHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  chatName: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
    flexShrink: 1,
  },
  samplePill: {
    paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6,
    backgroundColor: Colors.veryLightPink, marginRight: 6,
  },
  samplePillText: { fontSize: 10.5, fontWeight: '600', color: Colors.darkPink },
  chatTime: {
    fontSize: 12,
    color: Colors.textMuted,
    fontWeight: '500',
  },
  chatMsgRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  chatMsgText: {
    fontSize: 14,
    color: Colors.textSecondary,
    fontWeight: '500',
    flex: 1,
    marginRight: 8,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 40,
    paddingBottom: 100,
  },
  emptyIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: Colors.veryLightPink,
    borderWidth: 1.5,
    borderColor: Colors.lightPink,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.text,
    marginBottom: 8,
  },
  emptyAction: {
    marginTop: 18, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 999,
    backgroundColor: Colors.pink,
  },
  emptyActionText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14.5 },
  emptyDescription: {
    fontSize: 14,
    color: Colors.textSecondary,
    fontWeight: '500',
    textAlign: 'center',
    lineHeight: 20,
  },
});

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, StyleSheet, FlatList, Platform, TouchableOpacity, Modal, Alert, Pressable, Keyboard, ActivityIndicator } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text, TextInput } from '../../components/ui/AppText';
import EmojiText, { hasEmoji, emojiLineHeight } from '../../components/ui/EmojiText';
import { Image as ExpoImage } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import StickerArt from '../../components/chat/StickerArt';
import StickerPicker from '../../components/chat/StickerPicker';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Colors, Gradients } from '../../constants/theme';
import { D, R, T, card, cardShadow } from '../../constants/design';
import Avatar from '../../components/ui/Avatar';
import Button from '../../components/ui/Button';
import { ArrowLeft, Send, MoreVertical, X, Image as ImageIcon, Smile } from 'lucide-react-native';
import {
  CHAT_POLL_INTERVAL_MS,
  fetchChatHistory,
  fetchChatUpdates,
  sendChatMessage,
  sendChatImage,
  sendStickerMessage,
  startConversation,
} from '../../services/socket';
import { type Message } from '../../types';
import { DEMO_MODE } from '../../config/demo';
import {
  fetchConversations,
  blockUser,
  type ChatMessage,
  endMatchSession,
} from '../../services/chat';
import { fetchDiscoveryFeed } from '../../services/matching';
import { fetchPersonProfile } from '../../services/likes';
import VerifiedBadge from '../../components/ui/VerifiedBadge';
import ReportSheet from '../../components/ReportSheet';

import { getUserCache, getAccessToken } from '../../utils/storage';
import { getApiBaseUrl } from '../../config/api';
import { findDemoChat } from '../../data/demoChats';
import { safeBack, useSafeHardwareBack } from '../../utils/navigation';
import { useKeyboardHeight } from '../../hooks/use-keyboard-height';

const timeLabel = (date: string) => new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Shrink a picked photo before it is uploaded.
 *
 * The backend runs on a host that refuses any request body over 4.5 MB, and it
 * answers that by closing the connection mid-upload, which on the phone reads
 * as "could not reach VibeMatch" rather than "too large". A camera file is
 * routinely several megabytes, so the picture is re-encoded down to a budget
 * that cannot hit that wall, trying smaller renders until one fits.
 */
const CHAT_IMAGE_BUDGET_BYTES = 1_200_000;
const CHAT_IMAGE_STEPS = [
  { side: 1440, quality: 0.7 },
  { side: 1280, quality: 0.6 },
  { side: 1024, quality: 0.5 },
  { side: 800, quality: 0.45 },
];

async function prepareChatImage(asset: ImagePicker.ImagePickerAsset) {
  let smallest = {
    uri: asset.uri,
    name: asset.fileName || `photo-${Date.now()}.jpg`,
    type: asset.mimeType || 'image/jpeg',
    bytes: asset.fileSize || 0,
  };
  try {
    for (const step of CHAT_IMAGE_STEPS) {
      const context = ImageManipulator.manipulate(asset.uri);
      const width = asset.width || 0;
      const height = asset.height || 0;
      if (width >= height) context.resize({ width: Math.min(step.side, width || step.side) });
      else context.resize({ height: Math.min(step.side, height || step.side) });
      const rendered = await context.renderAsync();
      // base64 is the only size the manipulator reports; it is small at this
      // budget and it lets the upload stop as soon as the picture fits.
      const saved = await rendered.saveAsync({ compress: step.quality, format: SaveFormat.JPEG, base64: true });
      const bytes = Math.floor(((saved.base64?.length ?? 0) * 3) / 4);
      const candidate = { uri: saved.uri, name: `photo-${Date.now()}.jpg`, type: 'image/jpeg', bytes };
      if (!smallest.bytes || bytes < smallest.bytes) smallest = candidate;
      if (bytes > 0 && bytes <= CHAT_IMAGE_BUDGET_BYTES) return candidate;
    }
  } catch {
    // Fall through to whatever was produced, or to the picked file itself.
  }
  return smallest;
}


export default function ChatRoomScreen() {
  const { id, topic, matchId } = useLocalSearchParams();
  const activeTopic = typeof topic === 'string' ? topic : 'Gaming';
  const routeId = typeof id === 'string' ? id : '';
  const initialMatchId = typeof matchId === 'string' ? matchId : '';
  return <ChatConversation key={JSON.stringify([routeId, initialMatchId])}
    routeId={routeId} initialMatchId={initialMatchId} activeTopic={activeTopic} />;
}

function ChatConversation({ routeId, initialMatchId, activeTopic }: {
  routeId: string; initialMatchId: string; activeTopic: string;
}) {
  const router = useRouter();
  useSafeHardwareBack(router, '/chats');
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  // Edge-to-edge Android does not resize the window for the keyboard, so the
  // composer is padded by the reported keyboard height while it is open and by
  // the navigation-bar inset while it is closed. Either way it sits fully
  // above whatever is at the bottom of the screen.
  // Focusing the composer is the reliable moment to re-measure: some devices
  // report a stale height on the very first open, which left the composer under
  // the keyboard. Whichever measurement is larger wins.
  const [focusInset, setFocusInset] = useState(0);
  const refreshKeyboardInset = () => {
    const measured = Keyboard.metrics?.()?.height ?? 0;
    setFocusInset(measured > 0 ? measured : 0);
  };
  const effectiveKeyboard = Math.max(keyboardHeight, focusInset);
  const composerBottomPad = effectiveKeyboard > 0
    ? effectiveKeyboard + 8
    : Math.max(insets.bottom, 12) + 8;

  // The composer rises with the keyboard; the list has to follow so the last
  // message is not left underneath it.
  useEffect(() => {
    if (effectiveKeyboard <= 0) return;
    const timer = setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 120);
    return () => clearTimeout(timer);
  }, [effectiveKeyboard]);
  const activeMatch = useRef(initialMatchId);
  const me = useRef('');
  const peer = useRef('');
  const mounted = useRef(true);
  const generation = useRef(0);
  const [recipient, setRecipient] = useState<{ id: string; name: string; avatar?: string; verified?: boolean } | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputVal, setInputVal] = useState('');
  // The message being replied to, shown above the composer until it is sent or
  // cancelled, and the message the long-press menu is open for.
  const [replyTarget, setReplyTarget] = useState<Message | null>(null);
  const [messageMenu, setMessageMenu] = useState<Message | null>(null);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [viewerUri, setViewerUri] = useState<string | null>(null);
  const [attachBusy, setAttachBusy] = useState(false);
  // A chat picture is private, so its request carries the same token as the
  // rest of the conversation.
  const [mediaHeaders, setMediaHeaders] = useState<Record<string, string>>({});
  useEffect(() => {
    getAccessToken().then((token) => { if (token) setMediaHeaders({ Authorization: `Bearer ${token}` }); });
  }, []);
  const [chatError, setChatError] = useState('');
  const cursorRef = useRef(0);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const flatListRef = useRef<FlatList>(null);
  const busySends = useRef(new Set<string>());
  const [isDemoChat, setIsDemoChat] = useState(false);
  const [menuVisible, setMenuVisible] = useState(false);
  const [reportTarget, setReportTarget] = useState<{ userId: string; name?: string; messageId?: string; preview?: string } | null>(null);
  const icebreakerText = `Hey! What do you enjoy most about ${activeTopic.toLowerCase()}?`;

  const mergeMessage = useCallback((incoming: Message) => {
    if (!mounted.current) return;
    setMessages((items) => {
      const related = (item: Message) => item.id === incoming.id ||
        (incoming.clientMessageId && item.clientMessageId === incoming.clientMessageId && item.sender === incoming.sender);
      const existing = items.find(related);
      if (existing?.delivery === 'delivered' && incoming.delivery === 'sent') {
        return items;
      }
      return [...items.filter((item) => !related(item)), incoming]
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    });
  }, []);
  const showMessage = useCallback((message: ChatMessage) => {
    const sentByMe = message.senderId === me.current;
    mergeMessage({
      id: message.id,
      sender: sentByMe ? 'me' : 'them',
      text: message.content,
      time: timeLabel(message.createdAt),
      createdAt: message.createdAt,
      clientMessageId: message.clientMessageId,
      delivery: sentByMe ? (message.deliveredAt ? 'delivered' : 'sent') : undefined,
      replyTo: message.replyTo
        ? {
            id: message.replyTo.id,
            sender: message.replyTo.senderId === me.current ? 'me' : 'them',
            text: message.replyTo.content,
          }
        : undefined,
      kind: message.kind === 'image' || message.kind === 'sticker' ? message.kind : 'text',
      stickerId: message.stickerId,
      imageUri: message.mediaUrl ? `${getApiBaseUrl()}${message.mediaUrl}` : undefined,
    });
  }, [mergeMessage]);
  useEffect(() => {
    mounted.current = true;
    generation.current++;
    let cancelled = false;
    activeMatch.current = initialMatchId;
    peer.current = '';
    cursorRef.current = 0;

    // History first, then poll from the cursor it returns. There is no socket
    // to hold open on a serverless backend, so this is how the screen stays
    // current: the same conversation, read every few seconds.
    const loadHistory = async () => {
      const target = activeMatch.current;
      if (!target) return;
      const response = await fetchChatHistory(target);
      if (cancelled || activeMatch.current !== target) return;
      response.messages.forEach(showMessage);
      if (response.cursor > cursorRef.current) cursorRef.current = response.cursor;
    };
    const poll = async () => {
      const target = activeMatch.current;
      if (cancelled || !target) return;
      try {
        const response = await fetchChatUpdates(target, cursorRef.current);
        if (cancelled || activeMatch.current !== target) return;
        if (response.cursor > cursorRef.current) cursorRef.current = response.cursor;
        response.messages.forEach(showMessage);
      } catch {
        // A missed poll is not a chat error; the next tick retries.
      }
    };
    const init = async () => {
      // A sample conversation runs entirely from the local fixture: no match
      // id, no history request, no polling. Sending appends on the device.
      const demo = findDemoChat(initialMatchId) || findDemoChat(routeId);
      if (demo) {
        if (cancelled) return;
        setIsDemoChat(true);
        peer.current = 'demo-peer';
        setRecipient({ id: 'demo-peer', name: demo.name });
        demo.messages.forEach((message, index) => {
          const at = new Date(Date.now() - message.minutesAgo * 60_000).toISOString();
          mergeMessage({
            id: `${demo.id}-${index}`,
            sender: message.sender,
            text: message.text,
            time: timeLabel(at),
            createdAt: at,
          });
        });
        return;
      }
      const cached = await getUserCache();
      if (cancelled) return;
      me.current = cached?.id || '';
      const conversations = await fetchConversations();
      if (cancelled) return;
      const existing = conversations.find((item) => item.id === initialMatchId || item.id === routeId || item.otherUser?.id === routeId);
      if (existing?.otherUser) {
        activeMatch.current = existing.matchId || existing.id;
        peer.current = existing.otherUser.id;
        setRecipient(existing.otherUser);
      } else {
        const found = (await fetchDiscoveryFeed(100)).find((user) => user.id === routeId);
        if (cancelled) return;
        if (found) {
          peer.current = found.id;
          setRecipient({ id: found.id, name: found.name, avatar: found.avatar, verified: found.verificationStatus === 'verified' });
        } else {
          // Not on this page of discovery: ask for the profile itself so the
          // header and the first send do not depend on what Explore happened
          // to have loaded.
          try {
            const person = await fetchPersonProfile(routeId);
            if (cancelled) return;
            peer.current = person.id;
            setRecipient({ id: person.id, name: person.name, avatar: person.avatar, verified: person.verified });
          } catch { /* the conversation still opens; sending reports its own error */ }
        }
      }
      try {
        await loadHistory();
      } catch (error) {
        if (!cancelled) setChatError(error instanceof Error ? error.message : 'Could not load messages.');
      }
      if (cancelled) return;
      pollRef.current = setInterval(() => { void poll(); }, CHAT_POLL_INTERVAL_MS);
    };
    void init().catch(() => { if (!cancelled) setChatError('Could not open this conversation. Please try again.'); });
    return () => {
      cancelled = true;
      mounted.current = false;
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [initialMatchId, routeId, showMessage]);

  useEffect(() => {
    const timer = setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 150);
    return () => clearTimeout(timer);
  }, [messages]);

  const send = (item: Message) => {
    const key = item.clientMessageId!;
    if (busySends.current.has(key)) return;
    setChatError('');
    const activeGeneration = generation.current;
    busySends.current.add(key);
    mergeMessage({ ...item, delivery: 'pending' });
    void (async () => {
      try {
        // A direct chat opened from discovery has no match id yet; the HTTP
        // send needs one, so ask the server to start (or resume) it first.
        if (!activeMatch.current) {
          if (!peer.current) throw new Error('Pick someone to chat with first.');
          activeMatch.current = await startConversation(peer.current);
        }
        const stored = await sendChatMessage(activeMatch.current, item.text, key, item.replyTo?.id);
        if (!mounted.current || generation.current !== activeGeneration) return;
        if (typeof stored.seq === 'number' && stored.seq > cursorRef.current) cursorRef.current = stored.seq;
        showMessage(stored);
      } catch (error) {
        if (!mounted.current || generation.current !== activeGeneration) return;
        setMessages((items) => items.map((other) =>
          other.clientMessageId === key && other.delivery === 'pending' ? { ...other, delivery: 'failed' } : other));
        setChatError(error instanceof Error ? error.message : 'Could not send that message.');
      } finally {
        busySends.current.delete(key);
      }
    })();
  };

  const handleSendMessage = (text: string) => {
    if (!text.trim() || !peer.current) return;
    const id = 'msg-' + Date.now() + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    const now = new Date().toISOString();
    const quoted = replyTarget;
    setInputVal('');
    setReplyTarget(null);
    const item: Message = {
      id, clientMessageId: id, sender: 'me', text: text.trim(), createdAt: now, time: timeLabel(now),
      ...(quoted ? { replyTo: { id: quoted.id, sender: quoted.sender, text: quoted.text } } : {}),
    };
    if (DEMO_MODE || isDemoChat) mergeMessage(item); else send(item);
  };

  const sendSticker = async (stickerId: string) => {
    setStickerOpen(false);
    if (!peer.current) return;
    const id = 'stk-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    const now = new Date().toISOString();
    mergeMessage({
      id, clientMessageId: id, sender: 'me', text: 'Sticker', createdAt: now, time: timeLabel(now),
      kind: 'sticker', stickerId, delivery: 'pending',
    });
    try {
      if (!activeMatch.current) activeMatch.current = await startConversation(peer.current);
      const stored = await sendStickerMessage(activeMatch.current, stickerId, id);
      if (typeof stored.seq === 'number' && stored.seq > cursorRef.current) cursorRef.current = stored.seq;
      showMessage(stored);
    } catch (error) {
      setMessages((items) => items.map((other) => (other.id === id ? { ...other, delivery: 'failed' } : other)));
      setChatError(error instanceof Error ? error.message : 'Could not send that sticker.');
    }
  };

  const pickAndSendImage = async () => {
    if (attachBusy || !peer.current) return;
    setChatError('');
    try {
      if (Platform.OS !== 'web') {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) { setChatError('Allow photo access to send a picture.'); return; }
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
        allowsMultipleSelection: false,
      });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      setAttachBusy(true);
      const id = 'img-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      const now = new Date().toISOString();
      mergeMessage({
        id, clientMessageId: id, sender: 'me', text: 'Photo', createdAt: now, time: timeLabel(now),
        kind: 'image', imageUri: asset.uri, delivery: 'pending',
      });
      if (!activeMatch.current) activeMatch.current = await startConversation(peer.current);
      const stored = await sendChatImage(activeMatch.current, await prepareChatImage(asset));
      if (typeof stored.seq === 'number' && stored.seq > cursorRef.current) cursorRef.current = stored.seq;
      showMessage(stored);
    } catch (error) {
      setChatError(error instanceof Error ? error.message : 'Could not send that picture.');
    } finally {
      setAttachBusy(false);
    }
  };

  /** Jump to the message a reply quotes, when it is still in this thread. */
  const jumpToMessage = (messageId: string) => {
    const index = messages.findIndex((entry) => entry.id === messageId);
    if (index < 0) return;
    flatListRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.4 });
  };

  const confirmAction = (action: 'block' | 'end') => {
    const label = action === 'block' ? 'Block user' : 'End chat';
    const run = async () => {
      try {
        if (action === 'block' && peer.current) await blockUser(peer.current);
        else if (action === 'end' && activeMatch.current) await endMatchSession(activeMatch.current);
        router.replace('/chats');
      } catch (error) { setChatError(error instanceof Error ? error.message : 'Could not update this conversation.'); }
    };
    setMenuVisible(false);
    if (Platform.OS === 'web') { if (window.confirm(label + '?')) void run(); }
    else Alert.alert(label, label + '?', [{ text: 'Cancel', style: 'cancel' },
      { text: label, style: 'destructive', onPress: run }]);
  };

  const renderMessageBubble = ({ item }: { item: Message }) => {
    const isMe = item.sender === 'me';
    
    if (item.kind === 'sticker') {
      return (
        <View style={[styles.stickerRow, isMe ? styles.myBubbleWrapper : styles.theirBubbleWrapper]}>
          <Pressable onLongPress={() => setMessageMenu(item)} delayLongPress={400}>
            <StickerArt id={item.stickerId || 'heart-sparkle'} size={124} />
          </Pressable>
          <Text style={[styles.timeText, isMe ? styles.myTimeText : styles.theirTimeText]}>
            {item.time}
            {isMe && item.delivery === 'pending' ? ' · sending' : isMe && item.delivery === 'failed' ? ' · not sent' : ''}
          </Text>
        </View>
      );
    }

    return (
      <View style={[styles.bubbleWrapper, isMe ? styles.myBubbleWrapper : styles.theirBubbleWrapper]}>
        <Pressable
          onLongPress={() => setMessageMenu(item)}
          delayLongPress={400}
          style={[
            styles.bubble,
            isMe ? styles.myBubble : styles.theirBubble,
            item.kind === 'image' ? styles.imageBubble : null,
          ]}
        >
          {item.replyTo ? (
            <Pressable
              onPress={() => jumpToMessage(item.replyTo!.id)}
              style={[styles.quoteBlock, isMe ? styles.myQuoteBlock : styles.theirQuoteBlock]}
              accessibilityRole="button"
              accessibilityLabel={`Replying to ${item.replyTo.sender === 'me' ? 'your message' : 'their message'}: ${item.replyTo.text}`}
            >
              <View style={[styles.quoteBar, isMe ? styles.myQuoteBar : styles.theirQuoteBar]} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.quoteName, isMe ? styles.myQuoteName : styles.theirQuoteName]} numberOfLines={1}>
                  {item.replyTo.sender === 'me' ? 'You' : (recipient?.name || 'Them')}
                </Text>
                <EmojiText
                  numberOfLines={2}
                  style={[styles.quoteText, isMe ? styles.myQuoteText : styles.theirQuoteText]}
                >
                  {item.replyTo.text}
                </EmojiText>
              </View>
            </Pressable>
          ) : null}
          {item.kind === 'image' && item.imageUri ? (
            <Pressable onPress={() => setViewerUri(item.imageUri || null)} accessibilityRole="imagebutton" accessibilityLabel="Open picture">
              <ExpoImage
                source={{ uri: item.imageUri, headers: mediaHeaders }}
                style={styles.messageImage}
                contentFit="cover"
                autoplay
                transition={120}
              />
            </Pressable>
          ) : (
            <EmojiText
              style={[
                styles.bubbleText,
                isMe ? styles.myBubbleText : styles.theirBubbleText,
                hasEmoji(item.text) ? { lineHeight: emojiLineHeight(styles.bubbleText.fontSize) } : null,
              ]}
            >
              {item.text}
            </EmojiText>
          )}
        </Pressable>
        <Text style={[styles.timeText, isMe ? styles.myTimeText : styles.theirTimeText]}>
          {item.time}
          {isMe && item.delivery === 'pending' ? ' · sending' : isMe && item.delivery === 'failed' ? ' · not sent' : ''}
        </Text>
        {item.delivery === 'failed' ? (
          <TouchableOpacity onPress={() => send(item)}>
            <Text style={styles.retryText}>Retry send</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => safeBack(router, '/chats')} style={styles.backBtn}>
          <ArrowLeft size={21} color={D.ink} strokeWidth={2.2} />
        </TouchableOpacity>
        
        {recipient && (
          <View style={styles.headerInfo}>
            <Pressable
              onPress={() => router.push(`/people/${recipient.id}`)}
              accessibilityRole="button"
              accessibilityLabel={`Open ${recipient.name}'s profile`}
              hitSlop={6}
            >
              <Avatar source={recipient.avatar} size={40} />
            </Pressable>
            <View style={styles.headerNameWrapper}>
              <View style={styles.headerNameRow}>
                <Text style={styles.headerName} numberOfLines={1}>{recipient.name}</Text>
                {recipient.verified && <VerifiedBadge size={13} />}
              </View>
            </View>
          </View>
        )}
        
        <TouchableOpacity onPress={() => setMenuVisible(true)} style={styles.menuBtn}>
          <MoreVertical size={19} color={D.ink} />
        </TouchableOpacity>
      </View>

      {/* Message List */}
      <View style={styles.chatContainer}>
        <FlatList
          ref={flatListRef}
          data={messages}
          keyExtractor={(item) => item.id}
          renderItem={renderMessageBubble}
          contentContainerStyle={styles.listContent}
          style={styles.messageList}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          // A quote can point at a message that is far up the thread and not
          // laid out yet; without this the jump would throw instead of landing.
          onScrollToIndexFailed={({ index }) => {
            flatListRef.current?.scrollToOffset({ offset: index * 68, animated: true });
          }}
        />

        {/* Icebreaker suggest system */}
        {messages.length === 0 && (
          <View style={styles.icebreakerContainer}>
            <Text style={styles.icebreakerLabel}>💡 SUGGESTED ICEBREAKER</Text>
            <TouchableOpacity
              onPress={() => setInputVal(icebreakerText)}
              activeOpacity={0.8}
              style={styles.icebreakerBtn}
            >
              <Text style={styles.icebreakerText}>{icebreakerText}</Text>
            </TouchableOpacity>
          </View>
        )}

        {chatError ? (
          <Text accessibilityRole="alert" style={styles.chatErrorText}>{chatError}</Text>
        ) : null}

        {/* Input area */}
        <View style={[styles.inputArea, { paddingBottom: composerBottomPad }]}>
          {replyTarget ? (
            <View style={styles.replyStrip}>
              <View style={styles.replyStripBar} />
              <View style={{ flex: 1 }}>
                <Text style={styles.replyStripName} numberOfLines={1}>
                  {replyTarget.sender === 'me' ? 'Replying to yourself' : `Replying to ${recipient?.name || 'them'}`}
                </Text>
                <EmojiText numberOfLines={1} style={styles.replyStripText}>{replyTarget.text}</EmojiText>
              </View>
              <TouchableOpacity
                onPress={() => setReplyTarget(null)}
                accessibilityRole="button"
                accessibilityLabel="Cancel reply"
                style={styles.replyStripClose}
              >
                <X size={16} color={D.ink2} strokeWidth={2.4} />
              </TouchableOpacity>
            </View>
          ) : null}
          <View style={styles.composerTools}>
            <TouchableOpacity
              onPress={() => { void pickAndSendImage(); }}
              disabled={attachBusy}
              accessibilityRole="button"
              accessibilityLabel="Send a picture"
              style={styles.toolBtn}
            >
              {attachBusy ? <ActivityIndicator size="small" color={D.pink600} /> : <ImageIcon size={20} color={D.pink600} />}
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setStickerOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="Send a sticker"
              style={styles.toolBtn}
            >
              <Smile size={20} color={D.pink600} />
            </TouchableOpacity>
          </View>

          <View style={styles.textInputWrapper}>
            <TextInput
              placeholder="Type a message..."
              placeholderTextColor={Colors.textMuted}
              value={inputVal}
              onChangeText={setInputVal}
              style={[styles.chatInput, { includeFontPadding: true }]}
              maxLength={2000}
              multiline
              onFocus={refreshKeyboardInset}
              onBlur={() => setFocusInset(0)}
            />
          </View>

          <TouchableOpacity
            onPress={() => handleSendMessage(inputVal)}
            accessibilityRole="button"
            accessibilityLabel="Send message"
            disabled={!inputVal.trim() || !recipient}
            style={[styles.sendBtn, !inputVal.trim() && styles.sendBtnDisabled]}
          >
            {!!inputVal.trim() && (
              <LinearGradient
                colors={Gradients.brand}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
            )}
            <View style={{ zIndex: 2 }}>
              <Send size={17} color={!inputVal.trim() ? D.pink600 : '#FFFFFF'} fill={!inputVal.trim() ? D.pink600 : '#FFFFFF'} />
            </View>
          </TouchableOpacity>
        </View>
      </View>

      <StickerPicker
        visible={stickerOpen}
        onClose={() => setStickerOpen(false)}
        onPick={(id) => { void sendSticker(id); }}
      />

      <Modal visible={!!viewerUri} transparent animationType="fade" onRequestClose={() => setViewerUri(null)}>
        <Pressable style={styles.viewerOverlay} onPress={() => setViewerUri(null)}>
          {viewerUri ? (
            <ExpoImage
              source={{ uri: viewerUri, headers: mediaHeaders }}
              style={styles.viewerImage}
              contentFit="contain"
              autoplay
            />
          ) : null}
        </Pressable>
      </Modal>

      <Modal transparent animationType="fade" visible={!!messageMenu} onRequestClose={() => setMessageMenu(null)}>
        <Pressable style={styles.modalOverlay} onPress={() => setMessageMenu(null)}>
          <View style={styles.modalCard}>
            <Button
              title="Reply"
              onPress={() => {
                const target = messageMenu;
                setMessageMenu(null);
                if (target) setReplyTarget(target);
              }}
            />
            {messageMenu && messageMenu.sender === 'them' ? (
              <Button
                title="Report this message"
                onPress={() => {
                  const target = messageMenu;
                  setMessageMenu(null);
                  if (!peer.current || !target) return;
                  setReportTarget({ userId: peer.current, name: recipient?.name, messageId: target.id, preview: target.text });
                }}
              />
            ) : null}
            <Button title="Cancel" onPress={() => setMessageMenu(null)} />
          </View>
        </Pressable>
      </Modal>

      <Modal transparent animationType="fade" visible={menuVisible} onRequestClose={() => setMenuVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Button title="Report User" disabled={DEMO_MODE || !recipient} onPress={() => {
              if (!peer.current) return;
              setMenuVisible(false);
              setReportTarget({ userId: peer.current, name: recipient?.name });
            }} />
            <Button title="End Chat" disabled={DEMO_MODE} onPress={() => confirmAction('end')} />
            <Button title="Block User" disabled={DEMO_MODE || !recipient} onPress={() => confirmAction('block')} />
            <Button title="Cancel" onPress={() => setMenuVisible(false)} />
          </View>
        </View>
      </Modal>

      {reportTarget ? (
        <ReportSheet
          visible={Boolean(reportTarget)}
          onClose={() => setReportTarget(null)}
          targetUserId={reportTarget.userId}
          targetName={reportTarget.name}
          messageId={reportTarget.messageId}
          messagePreview={reportTarget.preview}
        />
      ) : null}

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: D.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10,
    paddingHorizontal: 14, paddingVertical: 10, backgroundColor: D.surface,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: D.line,
  },
  backBtn: {
    width: 36, height: 36, borderRadius: R.pill, alignItems: 'center', justifyContent: 'center',
    backgroundColor: D.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: D.line, ...cardShadow,
  },
  headerInfo: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerNameWrapper: { flex: 1 },
  headerNameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  headerName: { ...T.headline, fontSize: 15 },
  menuBtn: {
    width: 36, height: 36, borderRadius: R.pill, alignItems: 'center', justifyContent: 'center',
    backgroundColor: D.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: D.line,
  },
  chatContainer: { flex: 1 },
  messageList: { flex: 1 },
  listContent: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 12, gap: 10 },
  bubbleWrapper: { maxWidth: '82%' },
  stickerRow: { paddingVertical: 4 },
  composerTools: { flexDirection: 'row', alignItems: 'center', paddingLeft: 6, gap: 2 },
  toolBtn: { width: 34, height: 40, alignItems: 'center', justifyContent: 'center' },
  imageBubble: { padding: 3, overflow: 'hidden' },
  messageImage: { width: 208, height: 208, borderRadius: R.md, backgroundColor: D.bg },
  viewerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center' },
  viewerImage: { width: '100%', height: '80%' },
  myBubbleWrapper: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  theirBubbleWrapper: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  bubble: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: R.lg, overflow: 'hidden' },
  // The sent bubble used to be a saturated pink block with white text, which
  // swallowed both the words and the emoji. It is a soft pink card now with the
  // same dark ink as the incoming side; the side is told apart by the tint, the
  // corner and the alignment, not by fighting the text.
  myBubble: {
    backgroundColor: D.pink50,
    borderBottomRightRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(232,64,127,0.28)',
  },
  theirBubble: {
    backgroundColor: D.surface, borderBottomLeftRadius: 5,
    borderWidth: StyleSheet.hairlineWidth, borderColor: D.line,
  },
  bubbleText: { fontSize: 14.5, lineHeight: 20 },
  quoteBlock: {
    flexDirection: 'row',
    borderRadius: 10,
    paddingVertical: 6,
    paddingRight: 8,
    marginBottom: 6,
    overflow: 'hidden',
  },
  myQuoteBlock: { backgroundColor: 'rgba(232,64,127,0.09)' },
  theirQuoteBlock: { backgroundColor: 'rgba(232,64,127,0.08)' },
  quoteBar: { width: 3, borderRadius: 2, marginRight: 8 },
  myQuoteBar: { backgroundColor: D.pink },
  theirQuoteBar: { backgroundColor: D.pink },
  quoteName: { fontSize: 11.5, fontWeight: '800', marginBottom: 1 },
  myQuoteName: { color: D.pink600 },
  theirQuoteName: { color: D.pink600 },
  quoteText: { fontSize: 12.5, lineHeight: 17 },
  myQuoteText: { color: D.ink2 },
  theirQuoteText: { color: D.ink2 },
  replyStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 12,
    marginBottom: 6,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: D.pink50 ?? '#FFF0F5',
  },
  replyStripBar: { width: 3, borderRadius: 2, marginRight: 9, alignSelf: 'stretch', backgroundColor: D.pink },
  replyStripName: { fontSize: 11.5, fontWeight: '800', color: D.pink600, marginBottom: 1 },
  replyStripText: { fontSize: 12.5, lineHeight: 17, color: D.ink2 },
  replyStripClose: { padding: 6, marginLeft: 4 },
  myBubbleText: { color: D.ink },
  theirBubbleText: { color: D.ink },
  timeText: { fontSize: 11, lineHeight: 15, color: D.muted2, marginTop: 4, marginHorizontal: 2 },
  chatErrorText: {
    marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 12, paddingVertical: 9,
    borderRadius: R.md, backgroundColor: '#FDECEC', color: '#9D174D', fontSize: 12.5, lineHeight: 17,
  },
  myTimeText: { textAlign: 'right' },
  theirTimeText: { textAlign: 'left' },
  retryText: { fontSize: 11, fontWeight: '600', color: D.pink600, marginTop: 2 },
  icebreakerContainer: {
    marginHorizontal: 16, marginBottom: 10, padding: 12, borderRadius: R.md,
    backgroundColor: D.pink50, borderWidth: StyleSheet.hairlineWidth, borderColor: D.pink100,
  },
  icebreakerLabel: { ...T.eyebrow, color: D.pink600, marginBottom: 6 },
  icebreakerBtn: {},
  icebreakerText: { fontSize: 13, lineHeight: 19, color: D.ink2 },
  inputArea: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 14, paddingTop: 10,
    backgroundColor: D.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: D.line,
  },
  textInputWrapper: { flex: 1 },
  chatInput: {
    minHeight: 44, maxHeight: 110, borderRadius: R.md, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10,
    backgroundColor: D.bg, borderWidth: StyleSheet.hairlineWidth, borderColor: D.line,
    fontSize: 14.5, lineHeight: 20, color: D.ink, textAlignVertical: 'center',
  },
  sendBtn: {
    width: 40, height: 40, borderRadius: R.pill, alignItems: 'center', justifyContent: 'center',
    backgroundColor: D.pink, overflow: 'hidden',
  },
  sendBtnDisabled: { backgroundColor: D.pink50 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(26,17,25,0.45)', justifyContent: 'center', paddingHorizontal: 20 },
  modalCard: { ...card, padding: 18, gap: 10 },
});

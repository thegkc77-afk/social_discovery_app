import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, StyleSheet, FlatList, Platform, TouchableOpacity, Modal, ScrollView, Alert, Pressable } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text, TextInput } from '../../components/ui/AppText';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Colors, Gradients } from '../../constants/theme';
import { D, R, T, card, cardShadow } from '../../constants/design';
import Avatar from '../../components/ui/Avatar';
import Button from '../../components/ui/Button';
import { ArrowLeft, Send, Plus, MoreVertical, MapPin, Calendar, Clock, X } from 'lucide-react-native';
import {
  CHAT_POLL_INTERVAL_MS,
  fetchChatHistory,
  fetchChatUpdates,
  sendChatMessage,
  startConversation,
} from '../../services/socket';
import { type Message } from '../../types';
import { DEMO_MODE } from '../../config/demo';
import {
  saveMeetupInvite,
  fetchConversations,
  blockUser,
  updateMeetupInvite,
  type ChatMessage,
  type MeetupInvite,
  endMatchSession,
} from '../../services/chat';
import { fetchDiscoveryFeed } from '../../services/matching';
import VerifiedBadge from '../../components/ui/VerifiedBadge';
import ReportSheet from '../../components/ReportSheet';

import { getUserCache } from '../../utils/storage';
import { findDemoChat } from '../../data/demoChats';
import { safeBack, useSafeHardwareBack } from '../../utils/navigation';
import { useKeyboardHeight } from '../../hooks/use-keyboard-height';

const timeLabel = (date: string) => new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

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
  const composerBottomPad = keyboardHeight > 0
    ? keyboardHeight + 8
    : Math.max(insets.bottom, 12) + 8;

  // The composer rises with the keyboard; the list has to follow so the last
  // message is not left underneath it.
  useEffect(() => {
    if (keyboardHeight <= 0) return;
    const timer = setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 120);
    return () => clearTimeout(timer);
  }, [keyboardHeight]);
  const activeMatch = useRef(initialMatchId);
  const me = useRef('');
  const peer = useRef('');
  const mounted = useRef(true);
  const generation = useRef(0);
  const [recipient, setRecipient] = useState<{ id: string; name: string; avatar?: string; verified?: boolean } | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputVal, setInputVal] = useState('');
  const [chatError, setChatError] = useState('');
  const cursorRef = useRef(0);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const flatListRef = useRef<FlatList>(null);
  const busySends = useRef(new Set<string>());
  const [isDemoChat, setIsDemoChat] = useState(false);
  const [meetModalVisible, setMeetModalVisible] = useState(false);
  const [menuVisible, setMenuVisible] = useState(false);
  const [reportTarget, setReportTarget] = useState<{ userId: string; name?: string; messageId?: string; preview?: string } | null>(null);
  const [meetBusy, setMeetBusy] = useState(false);
  const meetLocked = useRef(false);
  const [meetPlace, setMeetPlace] = useState('');
  const [meetDate, setMeetDate] = useState('');
  const [meetTime, setMeetTime] = useState('');
  const [meetNote, setMeetNote] = useState('');
  const icebreakerText = `Hey! What do you enjoy most about ${activeTopic.toLowerCase()}?`;

  const mergeMessage = useCallback((incoming: Message) => {
    if (!mounted.current) return;
    setMessages((items) => {
      const related = (item: Message) => item.id === incoming.id ||
        (incoming.clientMessageId && item.clientMessageId === incoming.clientMessageId && item.sender === incoming.sender);
      const existing = items.find(related);
      if ((existing?.delivery === 'delivered' && incoming.delivery === 'sent') ||
          (existing?.isInvite && existing.inviteDetails?.status !== 'pending' && incoming.inviteDetails?.status === 'pending')) {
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
    });
  }, [mergeMessage]);
  const showMeetup = useCallback((invite: MeetupInvite) => mergeMessage({
    id: invite.id, sender: invite.proposedBy === me.current ? 'me' : 'them', text: '',
    time: timeLabel(invite.createdAt), createdAt: invite.createdAt, isInvite: true,
    inviteDetails: {
      place: invite.place, date: invite.date, time: invite.time, note: invite.note ?? '',
      status: invite.status.toLowerCase() as NonNullable<Message['inviteDetails']>['status'],
    },
  }), [mergeMessage]);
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
      response.meetups.forEach(showMeetup);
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
        response.meetups.forEach(showMeetup);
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
  }, [initialMatchId, routeId, showMeetup, showMessage]);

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
        const stored = await sendChatMessage(activeMatch.current, item.text, key);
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
    setInputVal('');
    const item: Message = { id, clientMessageId: id, sender: 'me', text: text.trim(), createdAt: now, time: timeLabel(now) };
    if (DEMO_MODE || isDemoChat) mergeMessage(item); else send(item);
  };

  const handleSendInvite = async () => {
    if (meetLocked.current) return;
    if (!activeMatch.current) { setChatError('Send a message before proposing a meetup.'); return; }
    meetLocked.current = true;
    setMeetBusy(true);
    setChatError('');
    try {
      showMeetup(await saveMeetupInvite(activeMatch.current, { place: meetPlace, date: meetDate, time: meetTime, note: meetNote }));
      setMeetModalVisible(false);
      setMeetPlace(''); setMeetDate(''); setMeetTime(''); setMeetNote('');
    } catch (error) { setChatError(error instanceof Error ? error.message : 'Could not send invitation.'); }
    finally { meetLocked.current = false; setMeetBusy(false); }
  };
  const changeInvite = async (id: string, status: Exclude<MeetupInvite['status'], 'PENDING'>) => {
    if (meetLocked.current || !activeMatch.current) return;
    meetLocked.current = true;
    setMeetBusy(true);
    setChatError('');
    try { showMeetup(await updateMeetupInvite(activeMatch.current, id, status)); }
    catch (error) { setChatError(error instanceof Error ? error.message : 'Could not update invitation.'); }
    finally { meetLocked.current = false; setMeetBusy(false); }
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
    
    if (item.isInvite && item.inviteDetails) {
      const details = item.inviteDetails;
      return (
        <View style={[styles.bubbleWrapper, isMe ? styles.myBubbleWrapper : styles.theirBubbleWrapper]}>
          <View style={styles.inviteCard}>
            <View style={styles.inviteCardHeader}>
              <Calendar size={15} color={Colors.pink} />
              <Text style={styles.inviteCardTitle}>Meetup invitation</Text>
            </View>
            
            <View style={styles.inviteDetailRow}>
              <MapPin size={13} color={Colors.textSecondary} />
              <Text style={styles.inviteDetailText}>{details.place}</Text>
            </View>
            <View style={styles.inviteDetailRow}>
              <Clock size={13} color={Colors.textSecondary} />
              <Text style={styles.inviteDetailText}>{details.date} · {details.time}</Text>
            </View>
            {details.note ? (
              <Text style={styles.inviteNote}>&quot;{details.note}&quot;</Text>
            ) : null}

            {details.status === 'pending' ? (
              isMe ? (
                <View>
                  <Text style={styles.statusPendingLabel}>Awaiting response</Text>
                  <TouchableOpacity disabled={meetBusy} onPress={() => changeInvite(item.id, 'CANCELLED')}><Text>Cancel invitation</Text></TouchableOpacity>
                </View>
              ) : (
                <View style={styles.inviteActions}>
                  <TouchableOpacity
                    disabled={meetBusy}
                    onPress={() => changeInvite(item.id, 'ACCEPTED')}
                    style={[styles.inviteActionBtn, styles.acceptBtn]}
                  >
                    <LinearGradient
                      colors={Gradients.brand}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={StyleSheet.absoluteFill}
                    />
                    <Text style={styles.acceptText}>Accept</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={meetBusy}
                    onPress={() => changeInvite(item.id, 'DECLINED')}
                    style={[styles.inviteActionBtn, styles.declineBtn]}
                  >
                    <Text style={styles.declineText}>Decline</Text>
                  </TouchableOpacity>
                </View>
              )
            ) : (
              <View style={[styles.inviteStatusBadge, details.status === 'accepted' ? styles.statusAccepted : styles.statusDeclined]}>
                <Text style={[styles.inviteStatusBadgeText, details.status === 'accepted' ? styles.statusAcceptedText : styles.statusDeclinedText]}>
                  {details.status === 'accepted' ? '✓ Invitation Accepted' : details.status === 'cancelled' ? 'Invitation Cancelled' : '✗ Invitation Declined'}
                </Text>
              </View>
            )}
          </View>
        </View>
      );
    }

    return (
      <View style={[styles.bubbleWrapper, isMe ? styles.myBubbleWrapper : styles.theirBubbleWrapper]}>
        <Pressable
          onLongPress={() => {
            if (isMe || !peer.current) return;
            setReportTarget({ userId: peer.current, name: recipient?.name, messageId: item.id, preview: item.text });
          }}
          delayLongPress={400}
          style={[
            styles.bubble,
            isMe ? styles.myBubble : styles.theirBubble,
          ]}
        >
          <Text style={[styles.bubbleText, isMe ? styles.myBubbleText : styles.theirBubbleText]}>
            {item.text}
          </Text>
        </Pressable>
        <Text style={[styles.timeText, isMe ? styles.myTimeText : styles.theirTimeText]}>
          {item.time}{isMe && item.delivery ? ' · ' + item.delivery : ''}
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
            <Avatar source={recipient.avatar} size={40} />
            <View style={styles.headerNameWrapper}>
              <View style={styles.headerNameRow}>
                <Text style={styles.headerName}>{recipient.name}</Text>
                {recipient.verified && <VerifiedBadge size={13} />}
              </View>
              <View style={styles.onlineRow}>
                <View style={styles.onlineDotSmall} />
                <Text style={styles.onlineTextSmall}>Online now</Text>
              </View>

            </View>
          </View>
        )}
        
        <TouchableOpacity onPress={() => setMenuVisible(true)} style={styles.menuBtn}>
          <MoreVertical size={19} color={D.ink} />
        </TouchableOpacity>
      </View>

      {/* Shared Topic Banner */}
      <View style={styles.sharedTopicBanner}>
        <Text style={styles.sharedTopicText}>
          <Text style={styles.bannerHighlight}>Icebreaker:</Text> You both love {String(activeTopic).toLowerCase()}. Ask what their favourite {String(activeTopic).toLowerCase()} spot is.
        </Text>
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

        {chatError ? <Text accessibilityRole="alert" style={{ paddingHorizontal: 18 }}>{chatError}</Text> : null}

        {/* Input area */}
        <View style={[styles.inputArea, { paddingBottom: composerBottomPad }]}>
          <TouchableOpacity
            onPress={() => { setChatError(''); setMeetModalVisible(true); }}
            disabled={!recipient || DEMO_MODE || isDemoChat}
            style={styles.plusBtn}
          >
            <Plus size={19} color={D.pink600} strokeWidth={2.4} />
          </TouchableOpacity>
          
          <View style={styles.textInputWrapper}>
            <TextInput
              placeholder="Type a message..."
              placeholderTextColor={Colors.textMuted}
              value={inputVal}
              onChangeText={setInputVal}
              style={styles.chatInput}
              maxLength={2000}
              multiline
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

      <Modal transparent animationType="fade" visible={menuVisible} onRequestClose={() => setMenuVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Button title="Propose Meetup" disabled={DEMO_MODE || !recipient} onPress={() => { setMenuVisible(false); setChatError(''); setMeetModalVisible(true); }} />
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

      {/* Plan Meetup Modal */}
      <Modal
        animationType="slide"
        transparent={true}
        visible={meetModalVisible}
        onRequestClose={() => setMeetModalVisible(false)}
      >
        <View style={[styles.modalOverlay, { paddingBottom: keyboardHeight }]}>
          <View style={[styles.modalCard, styles.meetModalCard]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Plan a Meetup</Text>
              <TouchableOpacity onPress={() => setMeetModalVisible(false)}>
                <X size={24} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalBody} keyboardShouldPersistTaps="handled">
              {/* Place select */}
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>WHERE</Text>
                <View style={styles.formInputWrapper}>
                  <MapPin size={18} color={Colors.pink} />
                  <TextInput
                    value={meetPlace}
                    placeholder="Public meeting place"
                    onChangeText={setMeetPlace}
                    style={styles.formInput}
                  />
                </View>
              </View>

              {/* Date select */}
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>DATE</Text>
                <View style={styles.formInputWrapper}>
                  <Calendar size={18} color={Colors.pink} />
                  <TextInput
                    value={meetDate}
                    placeholder="YYYY-MM-DD"
                    onChangeText={setMeetDate}
                    style={styles.formInput}
                  />
                </View>
              </View>

              {/* Time select */}
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>TIME</Text>
                <View style={styles.formInputWrapper}>
                  <Clock size={18} color={Colors.pink} />
                  <TextInput
                    value={meetTime}
                    placeholder="HH:MM (24-hour local time)"
                    onChangeText={setMeetTime}
                    style={styles.formInput}
                  />
                </View>
              </View>

              {/* Notes input */}
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>NOTE (OPTIONAL)</Text>
                <View style={styles.formInputWrapper}>
                  <TextInput
                    value={meetNote}
                    onChangeText={setMeetNote}
                    placeholder="E.g. Let's grab coffee!"
                    placeholderTextColor={Colors.textMuted}
                    style={[styles.formInput, { paddingLeft: 0 }]}
                  />
                </View>
              </View>
            </ScrollView>

            {chatError ? <Text accessibilityRole="alert">{chatError}</Text> : null}
            <Button
              onPress={handleSendInvite}
              loading={meetBusy}
              disabled={meetBusy}
              title="Send meetup invitation"
              style={styles.modalSubmitBtn}
            />
          </View>
        </View>
      </Modal>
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
  onlineRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  onlineDotSmall: { width: 6, height: 6, borderRadius: 3, backgroundColor: D.green },
  onlineTextSmall: { fontSize: 11.5, lineHeight: 14, color: D.muted, fontWeight: '500' },
  menuBtn: {
    width: 36, height: 36, borderRadius: R.pill, alignItems: 'center', justifyContent: 'center',
    backgroundColor: D.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: D.line,
  },
  sharedTopicBanner: {
    marginHorizontal: 16, marginTop: 12, padding: 12, borderRadius: R.md,
    backgroundColor: D.pink50, borderWidth: StyleSheet.hairlineWidth, borderColor: D.pink100,
  },
  sharedTopicText: { fontSize: 12.5, lineHeight: 18, color: D.ink2 },
  bannerHighlight: { fontWeight: '700', color: D.pink600 },
  chatContainer: { flex: 1 },
  messageList: { flex: 1 },
  meetModalCard: { maxHeight: '88%' },
  listContent: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 12, gap: 10 },
  bubbleWrapper: { maxWidth: '82%' },
  myBubbleWrapper: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  theirBubbleWrapper: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  bubble: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: R.lg, overflow: 'hidden' },
  myBubble: { backgroundColor: D.pink, borderBottomRightRadius: 5 },
  theirBubble: {
    backgroundColor: D.surface, borderBottomLeftRadius: 5,
    borderWidth: StyleSheet.hairlineWidth, borderColor: D.line,
  },
  bubbleText: { fontSize: 14.5, lineHeight: 20 },
  myBubbleText: { color: '#FFFFFF' },
  theirBubbleText: { color: D.ink },
  timeText: { fontSize: 10.5, lineHeight: 14, color: D.muted2, marginTop: 4, marginHorizontal: 2 },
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
  plusBtn: {
    width: 40, height: 40, borderRadius: R.pill, alignItems: 'center', justifyContent: 'center',
    backgroundColor: D.pink50,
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
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  modalTitle: { ...T.headline },
  modalBody: { gap: 12 },
  formGroup: { gap: 6 },
  formLabel: { ...T.eyebrow },
  formInputWrapper: {},
  formInput: {
    borderWidth: 1.5, borderColor: D.pink100, borderRadius: R.md, paddingHorizontal: 12, paddingVertical: 11,
    fontSize: 14, color: D.ink, backgroundColor: D.surface,
  },
  modalSubmitBtn: {},
  inviteCard: { ...card, padding: 14, marginTop: 2, maxWidth: '92%' },
  inviteCardHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  inviteCardTitle: { ...T.rowTitle },
  inviteDetailRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 },
  inviteDetailText: { ...T.small },
  inviteNote: { ...T.small, fontStyle: 'italic', marginTop: 8 },
  inviteActions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  inviteActionBtn: { flex: 1, height: 38, borderRadius: R.pill, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  acceptBtn: { backgroundColor: D.pink },
  acceptText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '700' },
  declineBtn: { backgroundColor: D.surface, borderWidth: 1.5, borderColor: D.pink100 },
  declineText: { color: D.pink600, fontSize: 13.5, fontWeight: '700' },
  statusPendingLabel: { ...T.small, marginTop: 10 },
  inviteStatusBadge: { marginTop: 12, paddingVertical: 7, paddingHorizontal: 12, borderRadius: R.pill, alignSelf: 'flex-start' },
  inviteStatusBadgeText: { fontSize: 12, fontWeight: '600' },
  statusAccepted: { backgroundColor: '#E7F6EF' },
  statusAcceptedText: { color: D.green },
  statusDeclined: { backgroundColor: D.pink50 },
  statusDeclinedText: { color: D.muted },
});

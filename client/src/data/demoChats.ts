/**
 * Sample conversations for the Chats tab.
 *
 * They exist only so a brand-new account does not stare at an empty screen
 * during development. Nothing here is a user account or a database row: the
 * list shows them only when the signed-in user has no real conversations, they
 * are rendered from this file, and opening one runs entirely on the device, so
 * anything typed into one is gone when the app restarts.
 *
 * That is exactly why they are development-only. A release build has no
 * `__DEV__`, so this is false there and the Chats tab shows its real empty
 * state instead of a conversation that cannot survive a restart.
 */
export const SHOW_DEMO_CHATS = typeof __DEV__ !== 'undefined' && __DEV__;

export type DemoChatMessage = {
  sender: 'me' | 'them';
  text: string;
  /** How long before "now" the message was sent, in minutes. */
  minutesAgo: number;
};

export type DemoChat = {
  id: string;
  name: string;
  topic: string;
  messages: DemoChatMessage[];
};

export const DEMO_CHATS: DemoChat[] = [
  {
    id: 'demo-chat-aanya',
    name: 'Aanya',
    topic: 'Music',
    messages: [
      { sender: 'them', text: 'Okay that playlist you mentioned is actually so good', minutesAgo: 96 },
      { sender: 'me', text: 'Told you. The third track is the one', minutesAgo: 92 },
      { sender: 'them', text: 'Been on repeat since morning. Any gigs happening this weekend?', minutesAgo: 41 },
    ],
  },
  {
    id: 'demo-chat-rohan',
    name: 'Rohan',
    topic: 'Gaming',
    messages: [
      { sender: 'me', text: 'Late night ranked tonight?', minutesAgo: 220 },
      { sender: 'them', text: 'In. I will be on by 10', minutesAgo: 214 },
      { sender: 'them', text: 'Bring the same squad from last time', minutesAgo: 213 },
    ],
  },
  {
    id: 'demo-chat-ishita',
    name: 'Ishita',
    topic: 'Travel',
    messages: [
      { sender: 'them', text: 'You said you had been to Rishikesh, right?', minutesAgo: 1500 },
      { sender: 'me', text: 'Twice. Best time is right after the monsoon', minutesAgo: 1490 },
      { sender: 'them', text: 'Adding it to the list then. Any place to stay you would go back to?', minutesAgo: 1487 },
    ],
  },
];

export const isDemoChatId = (id: string): boolean =>
  SHOW_DEMO_CHATS && DEMO_CHATS.some((chat) => chat.id === id);

export const findDemoChat = (id: string): DemoChat | null =>
  (SHOW_DEMO_CHATS && DEMO_CHATS.find((chat) => chat.id === id)) || null;

export type DemoChatSummary = {
  id: string;
  name: string;
  topic: string;
  lastMessage: string;
  timeLabel: string;
};

function timeLabelFor(minutesAgo: number): string {
  if (minutesAgo < 1) return 'now';
  if (minutesAgo < 60) return `${Math.round(minutesAgo)}m`;
  if (minutesAgo < 24 * 60) return `${Math.round(minutesAgo / 60)}h`;
  const days = Math.round(minutesAgo / (24 * 60));
  return days === 1 ? '1d' : `${days}d`;
}

/** What the Chats list renders when the account has no real conversations. */
export function demoChatSummaries(): DemoChatSummary[] {
  if (!SHOW_DEMO_CHATS) return [];
  return DEMO_CHATS.map((chat) => {
    const last = chat.messages[chat.messages.length - 1];
    return {
      id: chat.id,
      name: chat.name,
      topic: chat.topic,
      lastMessage: last?.text ?? '',
      timeLabel: timeLabelFor(last?.minutesAgo ?? 0),
    };
  });
}

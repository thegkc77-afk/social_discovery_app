export interface Message {
  id: string;
  sender: 'me' | 'them';
  text: string;
  time: string;
  createdAt?: string;
  clientMessageId?: string;
  delivery?: 'pending' | 'sent' | 'delivered' | 'failed';
  /** The message this one quotes, if it is a reply. */
  replyTo?: { id: string; sender: 'me' | 'them'; text: string };
  kind?: 'text' | 'image' | 'sticker';
  stickerId?: string;
  /** Local uri while it uploads, server path once it is stored. */
  imageUri?: string;
}

export type VerificationStatus =
  | 'not_started'
  | 'unverified'
  | 'pending'
  | 'processing'
  | 'verified'
  | 'failed'
  | 'manual_review'
  | 'expired'
  | 'cancelled';

export interface User {
  id: string;
  name: string;
  age: number;
  avatar: string;
  detailImage?: string;
  distance: string;
  /** Display name only (e.g. "Patna, India"). The API sends location as
      { name, latitude, longitude }; services normalize it to this string
      before it reaches the UI. Never render a raw API location object. */
  location: string;
  /** GPS coordinates kept for geolocation, nearby-user discovery and
      distance calculation. null when the location has no coordinates. */
  locationCoordinates?: { latitude: number; longitude: number } | null;
  online: boolean;
  vibes: string[];
  bio: string;
  likes: number;
  commentsCount: number;
  hasLiked: boolean;
  messages: Message[];
  verificationStatus: VerificationStatus;
  intent?: string;
  isAvailable?: boolean;
  phoneVerified?: boolean;
  twoFactorEnabled?: boolean;
  profileVerified?: boolean;
  profilePhotos?: string[];
  connectionIntents?: string[];
  talkNowAvailable?: boolean;
  verified?: boolean;
  /** True when the signed-in user has already liked this person. */
  liked?: boolean;
}


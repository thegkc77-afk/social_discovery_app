export const DISCOVERY_INTENTS = [
  { id: 'friendship', name: 'Friendship' },
  { id: 'someone_to_talk_to', name: 'Someone to Talk To' },
  { id: 'gaming_partner', name: 'Gaming Partner' },
  { id: 'study_partner', name: 'Study Partner' },
  { id: 'activity_partner', name: 'Activity Partner' },
  { id: 'dating', name: 'Dating' },
  { id: 'life_partner', name: 'Life Partner' },
  // Shown as FWB, the short form he asked for. The id stays put so anything
  // already stored keeps matching; the aliases below accept every wording.
  { id: 'friends_with_benefits', name: 'FWB' },
  { id: 'networking', name: 'Networking' },
] as const;

const key = (s: string) => s.trim().toLowerCase().replace(/[-\s]+/g, '_');

/** Wordings that map onto a catalog entry without being its id or its name. */
const INTENT_ALIASES: Record<string, string> = {
  friends: 'Friendship',
  just_talking: 'Someone to Talk To',
  talk: 'Someone to Talk To',
  fwb: 'FWB',
  friends_with_benefits: 'FWB',
  friends_with_benefit: 'FWB',
};

export function normalizeIntent(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = key(value);
  const alias = INTENT_ALIASES[normalized];
  if (alias) return alias;
  return DISCOVERY_INTENTS.find((option) => option.id === normalized || key(option.name) === normalized)?.name;
}

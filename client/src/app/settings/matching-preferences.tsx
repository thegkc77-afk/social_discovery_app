import React, { useEffect, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { Minus, Plus } from 'lucide-react-native';
import { Text } from '../../components/ui/AppText';
import {
  SettingsScreen, SettingsSection, ChipPicker, PrimaryButton, FieldLabel,
} from '../../components/settings/SettingsUI';
import { D, R, T } from '../../constants/design';
import {
  getMatchingPreferences, saveMatchingPreferences,
  INTERESTED_IN_OPTIONS, HOBBY_OPTIONS,
} from '../../services/settings';
import { fetchAvailableInterests, fetchAvailableIntents } from '../../services/users';

export default function MatchingPreferencesScreen() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [interestedIn, setInterestedIn] = useState<string[]>([]);
  const [minAge, setMinAge] = useState(18);
  const [maxAge, setMaxAge] = useState(60);
  const [relationshipIntent, setRelationshipIntent] = useState<string[]>([]);
  const [preferredInterests, setPreferredInterests] = useState<string[]>([]);
  const [preferredHobbies, setPreferredHobbies] = useState<string[]>([]);
  const [interestCatalog, setInterestCatalog] = useState<string[]>([]);
  const [intentCatalog, setIntentCatalog] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [saved, interests, intents] = await Promise.all([
          getMatchingPreferences(),
          fetchAvailableInterests(),
          fetchAvailableIntents(),
        ]);
        if (!active) return;
        setInterestedIn(saved.interestedIn);
        setMinAge(saved.minAge);
        setMaxAge(saved.maxAge);
        setRelationshipIntent(saved.relationshipIntent);
        setPreferredInterests(saved.preferredInterests);
        setPreferredHobbies(saved.preferredHobbies);
        setInterestCatalog(interests.map((item) => item.name));
        setIntentCatalog(intents.map((item) => item.name));
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Could not load your matching preferences.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const toggle = (list: string[], setList: (next: string[]) => void, value: string) => {
    setList(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  };

  const onSave = async () => {
    if (saving) return;
    if (minAge > maxAge) { setError('Minimum age cannot be above the maximum age.'); return; }
    setSaving(true);
    setError('');
    try {
      await saveMatchingPreferences({ interestedIn, minAge, maxAge, relationshipIntent, preferredInterests, preferredHobbies });
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your matching preferences.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsScreen title="Matching Preferences" subtitle="Who you see in Discovery and what you look for.">
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {loading ? <View style={styles.loadingWrap}><ActivityIndicator color={D.pink} /><Text style={styles.loading}>Loading...</Text></View> : null}
      {!loading ? (
        <>
          <FieldLabel>Interested in</FieldLabel>
          <ChipPicker options={INTERESTED_IN_OPTIONS} selected={interestedIn} onToggle={(v) => toggle(interestedIn, setInterestedIn, v)} />

          <FieldLabel>Age range</FieldLabel>
          <SettingsSection>
            <AgeRow label="Minimum age" value={minAge} onChange={setMinAge} min={18} max={maxAge} />
            <AgeRow label="Maximum age" value={maxAge} onChange={setMaxAge} min={minAge} max={100} isLast />
          </SettingsSection>
          <Text style={styles.rangeNote}>Showing people aged {minAge} to {maxAge}.</Text>

          <FieldLabel>Relationship intent</FieldLabel>
          <ChipPicker options={intentCatalog} selected={relationshipIntent} onToggle={(v) => toggle(relationshipIntent, setRelationshipIntent, v)} />

          <FieldLabel>Preferred interests</FieldLabel>
          <ChipPicker options={interestCatalog} selected={preferredInterests} onToggle={(v) => toggle(preferredInterests, setPreferredInterests, v)} />

          <FieldLabel>Preferred hobbies</FieldLabel>
          <ChipPicker options={HOBBY_OPTIONS} selected={preferredHobbies} onToggle={(v) => toggle(preferredHobbies, setPreferredHobbies, v)} />

          <PrimaryButton label="Save Changes" onPress={() => { void onSave(); }} busy={saving} />
          <TouchableOpacity onPress={() => router.back()} style={styles.cancelWrap}><Text style={styles.cancel}>Cancel</Text></TouchableOpacity>
        </>
      ) : null}
    </SettingsScreen>
  );
}

function AgeRow({ label, value, onChange, min, max, isLast }: { label: string; value: number; onChange: (next: number) => void; min: number; max: number; isLast?: boolean }) {
  return (
    <View style={[styles.ageRow, !isLast && styles.ageBorder]}>
      <Text style={styles.ageLabel}>{label}</Text>
      <View style={styles.stepper}>
        <TouchableOpacity
          onPress={() => onChange(Math.max(min, value - 1))}
          style={styles.stepBtn}
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${label}`}
        >
          <Minus size={16} color={D.pink600} strokeWidth={2.6} />
        </TouchableOpacity>
        <Text style={styles.ageValue}>{value}</Text>
        <TouchableOpacity
          onPress={() => onChange(Math.min(max, value + 1))}
          style={styles.stepBtn}
          accessibilityRole="button"
          accessibilityLabel={`Increase ${label}`}
        >
          <Plus size={16} color={D.pink600} strokeWidth={2.6} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  error: { ...T.small, color: '#9D174D', marginVertical: 8, marginHorizontal: 4 },
  loadingWrap: { alignItems: 'center', paddingVertical: 30 },
  loading: { ...T.small, marginTop: 8 },
  rangeNote: { ...T.caption, marginLeft: 4, marginTop: 6 },
  ageRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12 },
  ageBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: D.line },
  ageLabel: { ...T.rowTitle },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  stepBtn: {
    width: 32, height: 32, borderRadius: 16, borderWidth: 1.2, borderColor: D.pink100,
    alignItems: 'center', justifyContent: 'center', backgroundColor: D.surface,
  },
  ageValue: { ...T.rowTitle, minWidth: 26, textAlign: 'center' },
  cancelWrap: { alignItems: 'center', paddingVertical: 16 },
  cancel: { ...T.small, color: D.muted, fontWeight: '500' },
});

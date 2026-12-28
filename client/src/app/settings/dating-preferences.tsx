import React, { useEffect, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { Text } from '../../components/ui/AppText';
import { SettingsScreen, ChipPicker, PrimaryButton, FieldLabel } from '../../components/settings/SettingsUI';
import { D, T } from '../../constants/design';
import {
  getDatingPreferences, saveDatingPreferences,
  RELATIONSHIP_GOAL_OPTIONS, DATING_INTENTION_OPTIONS, CONNECTION_TYPE_OPTIONS,
  COMMUNICATION_OPTIONS, LIFESTYLE_OPTIONS,
} from '../../services/settings';

export default function DatingPreferencesScreen() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [relationshipGoals, setRelationshipGoals] = useState<string[]>([]);
  const [datingIntentions, setDatingIntentions] = useState<string[]>([]);
  const [connectionType, setConnectionType] = useState<string[]>([]);
  const [communicationPreferences, setCommunicationPreferences] = useState<string[]>([]);
  const [lifestylePreferences, setLifestylePreferences] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    void getDatingPreferences()
      .then((saved) => {
        if (!active) return;
        setRelationshipGoals(saved.relationshipGoals);
        setDatingIntentions(saved.datingIntentions);
        setConnectionType(saved.connectionType);
        setCommunicationPreferences(saved.communicationPreferences);
        setLifestylePreferences(saved.lifestylePreferences);
      })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : 'Could not load your dating preferences.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const toggle = (list: string[], setList: (next: string[]) => void, value: string) => {
    setList(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  };

  const onSave = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await saveDatingPreferences({ relationshipGoals, datingIntentions, connectionType, communicationPreferences, lifestylePreferences });
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your dating preferences.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsScreen title="Dating Preferences" subtitle="What you are looking for and how you like to connect.">
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {loading ? <View style={styles.loadingWrap}><ActivityIndicator color={D.pink} /><Text style={styles.loading}>Loading...</Text></View> : null}
      {!loading ? (
        <>
          <FieldLabel>Relationship goals</FieldLabel>
          <ChipPicker options={RELATIONSHIP_GOAL_OPTIONS} selected={relationshipGoals} onToggle={(v) => toggle(relationshipGoals, setRelationshipGoals, v)} />

          <FieldLabel>Dating intentions</FieldLabel>
          <ChipPicker options={DATING_INTENTION_OPTIONS} selected={datingIntentions} onToggle={(v) => toggle(datingIntentions, setDatingIntentions, v)} />

          <FieldLabel>Connection type</FieldLabel>
          <ChipPicker options={CONNECTION_TYPE_OPTIONS} selected={connectionType} onToggle={(v) => toggle(connectionType, setConnectionType, v)} />

          <FieldLabel>Communication preferences</FieldLabel>
          <ChipPicker options={COMMUNICATION_OPTIONS} selected={communicationPreferences} onToggle={(v) => toggle(communicationPreferences, setCommunicationPreferences, v)} />

          <FieldLabel>Lifestyle preferences</FieldLabel>
          <ChipPicker options={LIFESTYLE_OPTIONS} selected={lifestylePreferences} onToggle={(v) => toggle(lifestylePreferences, setLifestylePreferences, v)} />

          <PrimaryButton label="Save Changes" onPress={() => { void onSave(); }} busy={saving} />
          <TouchableOpacity onPress={() => router.back()} style={styles.cancelWrap}><Text style={styles.cancel}>Cancel</Text></TouchableOpacity>
        </>
      ) : null}
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  error: { ...T.small, color: '#9D174D', marginVertical: 8, marginHorizontal: 4 },
  loadingWrap: { alignItems: 'center', paddingVertical: 30 },
  loading: { ...T.small, marginTop: 8 },
  cancelWrap: { alignItems: 'center', paddingVertical: 16 },
  cancel: { ...T.small, color: D.muted, fontWeight: '500' },
});

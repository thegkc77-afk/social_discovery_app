import React, { useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { Text } from '../../components/ui/AppText';
import {
  SettingsScreen, SettingsSection, OptionRadio, PrimaryButton,
} from '../../components/settings/SettingsUI';
import { D, T } from '../../constants/design';
import { getDiscoveryPreferences, type DiscoveryPreferences } from '../../services/discoveryPreferences';

// The same list the API accepts (server/src/services/geo.ts). Fixed values
// replace the old tap-to-cycle control.
export const DISTANCE_OPTIONS = [1, 2, 5, 10, 15, 20, 30, 50, 100];

export default function DiscoveryDistanceScreen() {
  const router = useRouter();
  const [selected, setSelected] = useState<number | null>(null);
  const [saved, setSaved] = useState<DiscoveryPreferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void getDiscoveryPreferences()
      .then((value) => {
        if (!active) return;
        setSaved(value);
        setSelected(value.discoveryRadiusKm);
      })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : 'Could not load your distance.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const onSave = async () => {
    if (selected === null || saving) return;
    setSaving(true);
    setError('');
    try {
      await getDiscoveryPreferences({ discoveryRadiusKm: selected });
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your distance.');
    } finally {
      setSaving(false);
    }
  };

  const changed = saved !== null && selected !== null && saved.discoveryRadiusKm !== selected;

  return (
    <SettingsScreen
      title="Discovery Distance"
      subtitle="Choose how far away the people you see can be. Only one distance applies at a time."
      footer={
        <View>
          <PrimaryButton
            label={changed ? 'Save' : 'Saved'}
            onPress={() => { void onSave(); }}
            busy={saving}
            disabled={!changed || loading}
          />
          <Text onPress={() => router.back()} style={styles.cancel}>Cancel</Text>
        </View>
      }
    >
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {loading ? <Text style={styles.loading}>Loading your distance...</Text> : null}
      {!loading ? (
        <SettingsSection>
          {DISTANCE_OPTIONS.map((option, index) => (
            <OptionRadio
              key={option}
              label={option === 100 ? '100 km (everyone nearby)' : `${option} km`}
              selected={selected === option}
              onPress={() => setSelected(option)}
              isLast={index === DISTANCE_OPTIONS.length - 1}
            />
          ))}
        </SettingsSection>
      ) : null}
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  error: { ...T.small, color: '#9D174D', marginBottom: 10, marginHorizontal: 4 },
  loading: { ...T.small, marginVertical: 12, marginHorizontal: 4 },
  cancel: { textAlign: 'center', marginTop: 14, ...T.small, color: D.muted, fontWeight: '600' },
});

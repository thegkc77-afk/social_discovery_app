import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text, TextInput } from '../../components/ui/AppText';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, Search, MapPin, X, Check, CheckCircle2 } from 'lucide-react-native';
import { Colors } from '../../constants/theme';
import { useOnboarding } from '../../context/OnboardingContext';
import { completeProfileOnboarding, saveUserLocation, ProfileRequestError } from '../../services/users';
import { searchPlaces } from '../../services/geo';
import { safeBack } from '../../utils/navigation';

const POPULAR_CITIES = [
  { id: '1', name: 'Patna', state: 'Bihar, India', latitude: 25.5941, longitude: 85.1376 },
  { id: '2', name: 'Bangalore', state: 'Karnataka, India', latitude: 12.9716, longitude: 77.5946 },
  { id: '3', name: 'Mumbai', state: 'Maharashtra, India', latitude: 19.076, longitude: 72.8777 },
  { id: '4', name: 'Delhi', state: 'Delhi NCR, India', latitude: 28.6139, longitude: 77.209 },
  { id: '5', name: 'Hyderabad', state: 'Telangana, India', latitude: 17.385, longitude: 78.4867 },
  { id: '6', name: 'Kolkata', state: 'West Bengal, India', latitude: 22.5726, longitude: 88.3639 },
  { id: '7', name: 'Pune', state: 'Maharashtra, India', latitude: 18.5204, longitude: 73.8567 },
  { id: '8', name: 'Chennai', state: 'Tamil Nadu, India', latitude: 13.0827, longitude: 80.2707 },
  { id: '9', name: 'London', state: 'United Kingdom', latitude: 51.5074, longitude: -0.1278 },
  { id: '10', name: 'New York', state: 'United States', latitude: 40.7128, longitude: -74.006 },
];

type Place = {
  key: string;
  name: string;
  detail: string;
  latitude: number;
  longitude: number;
};

const POPULAR_ROWS: Place[] = POPULAR_CITIES.map((city) => ({
  key: `popular-${city.id}`,
  name: city.name,
  detail: city.state,
  latitude: city.latitude,
  longitude: city.longitude,
}));

/** "Patna, Bihar, India" -> name "Patna", detail "Bihar, India" for the row. */
function splitLabel(label: string): { name: string; detail: string } {
  const parts = label.split(',').map((part) => part.trim()).filter(Boolean);
  return { name: parts[0] || label, detail: parts.slice(1).join(', ') };
}

const SEARCH_DEBOUNCE_MS = 350;
const CONFIRM_VISIBLE_MS = 700;

export default function ManualLocationScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ returnTo?: string }>();
  const destination = params.returnTo === 'explore' ? '/explore' : params.returnTo === 'talk-now' ? '/talk-now' : null;
  const onboarding = useOnboarding();

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savedLabel, setSavedLabel] = useState('');
  const [saveError, setSaveError] = useState('');

  const sending = useRef(false);
  const navTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (navTimer.current) clearTimeout(navTimer.current);
  }, []);

  const trimmedQuery = query.trim();

  // Typing searches for any city or PIN code; the built-in list stays for the
  // common cases and as the offline fallback.
  useEffect(() => {
    if (trimmedQuery.length < 2) {
      setResults([]);
      setSearching(false);
      setSearchError('');
      return;
    }
    let active = true;
    setSearching(true);
    setSearchError('');
    const timer = setTimeout(() => {
      void searchPlaces(trimmedQuery)
        .then((places) => {
          if (!active) return;
          setResults(places.map((place, index) => {
            const { name, detail } = splitLabel(place.name);
            return {
              key: `result-${index}-${place.latitude}-${place.longitude}`,
              name,
              detail,
              latitude: place.latitude,
              longitude: place.longitude,
            };
          }));
          setSearching(false);
        })
        .catch((error) => {
          if (!active) return;
          setResults([]);
          setSearching(false);
          setSearchError(error instanceof Error ? error.message : 'Could not search for that place.');
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
      setSearching(false);
    };
  }, [trimmedQuery]);

  const popularRows = useMemo(() => {
    if (!trimmedQuery) return POPULAR_ROWS;
    const needle = trimmedQuery.toLowerCase();
    return POPULAR_ROWS.filter(
      (row) => row.name.toLowerCase().includes(needle) || row.detail.toLowerCase().includes(needle),
    );
  }, [trimmedQuery]);

  // Search results first, then any built-in city that still matches the query.
  const rows = useMemo(() => {
    if (!trimmedQuery) return popularRows;
    const seen = new Set(results.map((row) => row.name.toLowerCase()));
    return [...results, ...popularRows.filter((row) => !seen.has(row.name.toLowerCase()))];
  }, [results, popularRows, trimmedQuery]);

  const goTo = (href: string) => {
    if (navTimer.current) clearTimeout(navTimer.current);
    navTimer.current = setTimeout(() => {
      router.push(href as Parameters<typeof router.push>[0]);
    }, CONFIRM_VISIBLE_MS);
  };

  const handleSelect = async (place: Place) => {
    if (sending.current) return;
    sending.current = true;
    setSavingKey(place.key);
    setSaveError('');
    setSavedLabel('');
    const locationString = [place.name, place.detail].filter(Boolean).join(', ');
    try {
      await saveUserLocation(locationString, place.latitude, place.longitude, 'manual');
      onboarding.setLocation(locationString, { latitude: place.latitude, longitude: place.longitude });
      if (destination) {
        setSavedLabel(locationString);
        if (navTimer.current) clearTimeout(navTimer.current);
        navTimer.current = setTimeout(() => router.replace(destination), CONFIRM_VISIBLE_MS);
        return;
      }
      try {
        await completeProfileOnboarding();
      } catch (error) {
        // 409 means another onboarding step is still open. The location itself
        // is saved, so let the route guard send the user to that step instead of
        // trapping them here.
        if (!(error instanceof ProfileRequestError && error.status === 409)) throw error;
      }
      setSavedLabel(locationString);
      // The face check is gone, so the last step goes straight to the finish.
      goTo('/onboarding/profile-complete');
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save your location. Tap the place to try again.');
    } finally {
      sending.current = false;
      setSavingKey(null);
    }
  };

  // The keyboard's search key acts on what is on screen, so typing a city and
  // pressing enter finishes the step instead of doing nothing.
  const handleSubmit = () => {
    if (sending.current) return;
    const typed = trimmedQuery;
    if (!typed) return;
    const exact = rows.find((row) => row.name.toLowerCase() === typed.toLowerCase());
    const first = exact || rows[0];
    if (first) {
      void handleSelect(first);
      return;
    }
    if (!searching) {
      setSearchError(`No place matched "${typed}". Try a nearby city or a PIN code.`);
    }
  };

  const disabled = savingKey !== null;

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.content}
      >
        {/* Top Header */}
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => safeBack(router, destination || '/onboarding/location')}
            style={styles.backBtn}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <ArrowLeft size={22} color={Colors.text} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Set Location Manually</Text>
          <View style={{ width: 44 }} />
        </View>

        {/* Search Bar */}
        <View style={styles.searchSection}>
          <View style={styles.searchWrapper}>
            <Search size={20} color={Colors.textMuted} style={styles.searchIcon} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={handleSubmit}
              returnKeyType="search"
              placeholder="Search city or PIN code..."
              placeholderTextColor={Colors.textMuted}
              style={styles.searchInput}
              autoFocus
              editable={!disabled}
            />
            {query.length > 0 && (
              <TouchableOpacity onPress={() => setQuery('')} style={styles.clearBtn}>
                <X size={16} color={Colors.textMuted} />
              </TouchableOpacity>
            )}
          </View>
        </View>

        {savedLabel ? (
          <View style={styles.savedBanner}>
            <CheckCircle2 size={18} color="#1B7F4B" />
            <Text style={styles.savedText}>Location saved: {savedLabel}</Text>
          </View>
        ) : null}
        {saveError ? <Text accessibilityRole="alert" style={styles.errorText}>{saveError}</Text> : null}
        {searchError ? <Text accessibilityRole="alert" style={styles.errorText}>{searchError}</Text> : null}

        {/* Cities List */}
        <View style={styles.listSection}>
          <Text style={styles.sectionLabel}>
            {trimmedQuery ? 'SEARCH RESULTS' : 'POPULAR CITIES'}
          </Text>
          {searching ? (
            <View style={styles.searchingRow}>
              <ActivityIndicator color={Colors.pink} size="small" />
              <Text style={styles.searchingText}>Searching...</Text>
            </View>
          ) : null}
          <FlatList
            data={rows}
            keyExtractor={(item) => item.key}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            renderItem={({ item }) => {
              const isSaving = savingKey === item.key;
              return (
                <TouchableOpacity
                  onPress={() => { void handleSelect(item); }}
                  disabled={disabled}
                  activeOpacity={0.7}
                  style={[styles.cityRow, isSaving && styles.cityRowSelected]}
                >
                  <View style={styles.pinWrapper}>
                    <MapPin size={18} color={isSaving ? Colors.white : Colors.pink} />
                  </View>
                  <View style={styles.cityInfo}>
                    <Text style={[styles.cityName, isSaving && styles.cityNameSelected]}>
                      {item.name}
                    </Text>
                    {item.detail ? <Text style={styles.cityState}>{item.detail}</Text> : null}
                  </View>
                  {isSaving ? (
                    <View style={styles.checkWrapper}>
                      <ActivityIndicator color={Colors.pink} size="small" />
                    </View>
                  ) : null}
                </TouchableOpacity>
              );
            }}
            ListEmptyComponent={
              <View style={styles.emptyState}>
                <MapPin size={36} color={Colors.textMuted} opacity={0.5} />
                <Text style={styles.emptyTitle}>No locations found</Text>
                <Text style={styles.emptySubtitle}>
                  {trimmedQuery
                    ? `Nothing matched "${trimmedQuery}". Try a nearby city or a PIN code.`
                    : 'Search for a city or a PIN code to set your location.'}
                </Text>
              </View>
            }
          />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  content: {
    flex: 1,
  },
  header: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.white,
    borderWidth: 1.5,
    borderColor: '#F7C6D8',
  },
  headerTitle: {
    fontFamily: 'Outfit',
    fontSize: 18,
    fontWeight: '700',
    color: Colors.text,
  },
  searchSection: {
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  searchWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.white,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#F7C6D8',
    paddingHorizontal: 14,
    height: 52,
    shadowColor: Colors.pink,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
  },
  searchIcon: {
    marginRight: 10,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    color: Colors.text,
    fontFamily: 'Inter',
  },
  clearBtn: {
    padding: 4,
  },
  savedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 20,
    marginBottom: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#E9F7EF',
    borderWidth: 1,
    borderColor: '#BFE3CE',
  },
  savedText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: '#1B7F4B',
  },
  errorText: {
    color: '#9E284C',
    marginHorizontal: 20,
    marginBottom: 8,
    fontSize: 13,
  },
  searchingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  searchingText: {
    fontSize: 13,
    color: Colors.textSecondary,
  },
  listSection: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 0.8,
    marginBottom: 12,
  },
  cityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.white,
    padding: 14,
    borderRadius: 16,
    marginBottom: 10,
    borderWidth: 1.5,
    borderColor: '#F7C6D8',
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
    shadowRadius: 4,
    elevation: 1,
  },
  cityRowSelected: {
    borderColor: Colors.pink,
    backgroundColor: '#FFF1F5',
  },
  pinWrapper: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFF1F5',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  cityInfo: {
    flex: 1,
  },
  cityName: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
    fontFamily: 'Outfit',
  },
  cityNameSelected: {
    color: Colors.pink,
  },
  cityState: {
    fontSize: 13,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  checkWrapper: {
    marginLeft: 10,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
    marginTop: 12,
  },
  emptySubtitle: {
    fontSize: 13,
    color: Colors.textMuted,
    marginTop: 4,
    textAlign: 'center',
  },
});

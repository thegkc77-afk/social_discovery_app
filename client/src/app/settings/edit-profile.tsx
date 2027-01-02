import React, { useEffect, useState } from 'react';
import {
  View, StyleSheet, TouchableOpacity, TextInput as RNTextInput, Modal, ActivityIndicator, Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { Camera, MapPin, Plus, X } from 'lucide-react-native';
import { Text } from '../../components/ui/AppText';
import ProfileImage from '../../components/ui/ProfileImage';
import {
  SettingsScreen, SettingsSection, SettingsRow, ChipPicker, PrimaryButton, FieldLabel,
} from '../../components/settings/SettingsUI';
import { D, R, T, card } from '../../constants/design';
import {
  getOwnProfile, getProfileTags, getProfilePrompts, saveProfileTags, saveProfilePrompts,
  HOBBY_OPTIONS, GAMING_OPTIONS, PROMPT_OPTIONS, MAX_PROMPT_QUESTION_LENGTH,
  type ProfilePrompt,
} from '../../services/settings';
import { fetchAvailableInterests, fetchAvailableIntents, updateBasicProfile, saveUserInterests, saveUserIntents, saveUserLocation, saveUserPhotos } from '../../services/users';
import { searchPlaces } from '../../services/geo';
import type { ProfilePhotoInput } from '../../services/profilePhotos';
import { formatLocationName } from '../../utils/location';

const GENDERS = ['Man', 'Woman', 'Non-binary'];

export default function EditProfileScreen() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [name, setName] = useState('');
  const [day, setDay] = useState('');
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [gender, setGender] = useState('');
  const [bio, setBio] = useState('');
  const [education, setEducation] = useState('');
  const [occupation, setOccupation] = useState('');
  const [photos, setPhotos] = useState<ProfilePhotoInput[]>([]);
  const [interests, setInterests] = useState<string[]>([]);
  const [hobbies, setHobbies] = useState<string[]>([]);
  const [gaming, setGaming] = useState<string[]>([]);
  const [prompts, setPrompts] = useState<ProfilePrompt[]>([]);
  const [locationName, setLocationName] = useState('');
  // 'gps' means the phone supplies it; 'manual' means the person picked a city.
  const [locationSource, setLocationSource] = useState<'gps' | 'manual' | ''>('');
  const [interestCatalog, setInterestCatalog] = useState<string[]>([]);
  const [intents, setIntents] = useState<string[]>([]);
  const [intentCatalog, setIntentCatalog] = useState<string[]>([]);

  const [promptPickerOpen, setPromptPickerOpen] = useState(false);
  const [customPromptOpen, setCustomPromptOpen] = useState(false);
  const [customPrompt, setCustomPrompt] = useState('');
  const [customPromptError, setCustomPromptError] = useState('');
  const [locationOpen, setLocationOpen] = useState(false);
  const [manualCity, setManualCity] = useState('');
  const [locationBusy, setLocationBusy] = useState(false);
  const [locationError, setLocationError] = useState('');

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [profile, tags, savedPrompts, catalog, intentsAvailable] = await Promise.all([
          getOwnProfile(),
          getProfileTags(),
          getProfilePrompts(),
          fetchAvailableInterests(),
          fetchAvailableIntents(),
        ]);
        if (!active) return;
        setName(profile.name || '');
        const dob = (profile.dateOfBirth || '').split('-');
        if (dob.length === 3) { setYear(dob[0]); setMonth(dob[1]); setDay(dob[2]); }
        setGender(profile.gender || '');
        setBio(profile.bio || '');
        setEducation(profile.education || '');
        setOccupation(profile.occupation || '');
        setPhotos(profile.photos || []);
        setInterests(profile.interests || []);
        setHobbies(tags.hobbies || []);
        setGaming(tags.gaming || []);
        setPrompts(savedPrompts || []);
        setLocationName(formatLocationName(profile.location, ''));
        const source = (profile.location as { source?: string } | null | undefined)?.source;
        setLocationSource(source === 'gps' || source === 'manual' ? source : '');
        setInterestCatalog(catalog.map((item) => item.name));
        setIntents(profile.intents || []);
        setIntentCatalog(intentsAvailable.map((item) => item.name));
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Could not load your profile.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const toggle = (list: string[], setList: (next: string[]) => void, value: string) => {
    setList(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  };

  const pickPhotos = async () => {
    setError('');
    try {
      if (Platform.OS !== 'web') {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) { setError('Allow photo access to change your pictures.'); return; }
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: Math.max(1, 4 - photos.length),
        quality: 0.85,
      });
      if (!result.canceled) setPhotos([...photos, ...result.assets].slice(0, 4));
    } catch {
      setError('Could not open your photos. Try again.');
    }
  };

  const useCurrentLocation = async () => {
    if (locationBusy) return;
    setLocationBusy(true);
    setLocationError('');
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') { setLocationError('Location permission was denied. Enter a city instead.'); return; }
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const { latitude, longitude } = position.coords;
      const [place] = await Location.reverseGeocodeAsync({ latitude, longitude });
      const label = [place?.city || place?.subregion || place?.region, place?.country].filter(Boolean).join(', ') || 'Current location';
      await saveUserLocation(label, latitude, longitude, 'gps');
      setLocationSource('gps');
      setLocationName(label);
      setLocationOpen(false);
    } catch (e) {
      setLocationError(e instanceof Error ? e.message : 'Could not get your location.');
    } finally {
      setLocationBusy(false);
    }
  };

  const saveManualLocation = async () => {
    const city = manualCity.trim();
    if (!city || locationBusy) return;
    setLocationBusy(true);
    setLocationError('');
    try {
      // The server lookup answers city names and PIN codes on every Android
      // build; the phone's own geocoder is missing on some of them.
      const results = await searchPlaces(city);
      const first = results[0];
      if (!first) { setLocationError('That place could not be found. Try a nearby city name or a PIN code.'); return; }
      await saveUserLocation(first.name, first.latitude, first.longitude, 'manual');
      setLocationSource('manual');
      setLocationName(first.name);
      setManualCity('');
      setLocationOpen(false);
    } catch (e) {
      setLocationError(e instanceof Error ? e.message : 'Could not save that location.');
    } finally {
      setLocationBusy(false);
    }
  };

  const onSave = async () => {
    if (saving) return;
    setError('');
    if (name.trim().length < 2) { setError('Enter your name.'); return; }
    if (!gender) { setError('Choose a gender.'); return; }
    if (interests.length > 0 && interests.length < 3) { setError('Pick at least three interests, or none.'); return; }

    setSaving(true);
    try {
      const dob = day && month && year ? `${year}-${month}-${day}` : undefined;
      // These fields live in separate tables, so no write depends on another.
      // Sent one after another a save cost up to six round trips, and six
      // stalled ones looked exactly like a server that had died. They go
      // together now, and whatever did fail is named instead of swallowed.
      const writes: [string, Promise<unknown>][] = [
        ['your details', updateBasicProfile({
          name: name.trim(),
          ...(dob ? { dateOfBirth: dob } : {}),
          gender,
          bio,
          education,
          occupation,
        })],
        ['your interests', saveUserInterests(interests)],
        ['your hobbies and gaming', saveProfileTags({ hobbies, gaming })],
        ['your prompts', saveProfilePrompts(
          prompts
            .map((prompt) => ({ promptKey: prompt.promptKey.trim(), answer: prompt.answer.trim() }))
            .filter((prompt) => prompt.promptKey && prompt.answer),
        )],
      ];
      if (intents.length > 0) writes.push(['what you are looking for', saveUserIntents(intents)]);

      const results = await Promise.allSettled(writes.map(([, write]) => write));
      const failed = results
        .map((result, index) => (result.status === 'rejected' ? writes[index][0] : null))
        .filter((label): label is string => Boolean(label));

      const existingUrls = photos.filter((photo): photo is string => typeof photo === 'string');
      const hasNewUploads = photos.some((photo) => typeof photo !== 'string');
      if (hasNewUploads || existingUrls.length !== photos.length) {
        try {
          await saveUserPhotos(photos);
        } catch {
          failed.push('your photos');
        }
      }
      if (failed.length > 0) {
        setError(`Saved the rest, but ${failed.join(', ')} could not be saved. Try again.`);
        return;
      }
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  };

  const availablePrompts = PROMPT_OPTIONS.filter((option) => !prompts.some((prompt) => prompt.promptKey === option));

  // A question of his own: the server stores whatever question arrives as
  // prompt_key, so this needs no separate field or endpoint.
  const addCustomPrompt = () => {
    const question = customPrompt.trim().replace(/\s+/g, ' ');
    if (question.length < 3) {
      setCustomPromptError('Write a question of at least three characters.');
      return;
    }
    if (prompts.some((prompt) => prompt.promptKey.trim().toLowerCase() === question.toLowerCase())) {
      setCustomPromptError('That prompt is already on your profile.');
      return;
    }
    setPrompts([...prompts, { promptKey: question, answer: '' }]);
    setCustomPrompt('');
    setCustomPromptError('');
    setCustomPromptOpen(false);
    setPromptPickerOpen(false);
  };

  return (
    <SettingsScreen title="Edit Profile" subtitle="Everything here is saved to your account, never to onboarding.">
      {loading ? (
        <View style={styles.loadingWrap}><ActivityIndicator color={D.pink} /><Text style={styles.loading}>Loading your profile...</Text></View>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}

      {!loading ? (
        <>
          <FieldLabel>Photos</FieldLabel>
          <View style={styles.photoGrid}>
            {photos.map((photo, index) => (
              <View key={typeof photo === 'string' ? photo : photo.uri} style={styles.photoSlot}>
                {/* A placeholder sits behind the picture, so a tile whose photo
                    has not arrived yet reads as a photo slot instead of an
                    empty box with a remove button on it. */}
                <View style={styles.photoPlaceholder} pointerEvents="none">
                  <Camera size={22} color={D.pink100} strokeWidth={2} />
                </View>
                <ProfileImage uri={typeof photo === 'string' ? photo : photo.uri} style={styles.photo} />
                <TouchableOpacity
                  style={styles.removePhoto}
                  onPress={() => setPhotos(photos.filter((_, i) => i !== index))}
                  accessibilityRole="button"
                  accessibilityLabel="Remove photo"
                >
                  <X size={14} color="#FFFFFF" strokeWidth={3} />
                </TouchableOpacity>
              </View>
            ))}
            {photos.length < 4 ? (
              <TouchableOpacity style={[styles.photoSlot, styles.addPhoto]} onPress={() => { void pickPhotos(); }} accessibilityRole="button">
                <Camera size={22} color={D.pink} strokeWidth={2} />
                <Text style={styles.addPhotoText}>Add</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          <FieldLabel>Name</FieldLabel>
          <RNTextInput value={name} onChangeText={setName} style={styles.input} placeholder="Your name" placeholderTextColor={D.muted2} />

          <FieldLabel>Date of birth</FieldLabel>
          <View style={styles.dobRow}>
            <RNTextInput value={day} onChangeText={setDay} style={[styles.input, styles.dobInput]} keyboardType="number-pad" maxLength={2} placeholder="DD" placeholderTextColor={D.muted2} />
            <RNTextInput value={month} onChangeText={setMonth} style={[styles.input, styles.dobInput]} keyboardType="number-pad" maxLength={2} placeholder="MM" placeholderTextColor={D.muted2} />
            <RNTextInput value={year} onChangeText={setYear} style={[styles.input, styles.dobInputWide]} keyboardType="number-pad" maxLength={4} placeholder="YYYY" placeholderTextColor={D.muted2} />
          </View>

          <FieldLabel>Gender</FieldLabel>
          <ChipPicker options={GENDERS} selected={gender ? [gender] : []} onToggle={(value) => setGender(value)} />

          <FieldLabel>Bio</FieldLabel>
          <RNTextInput
            value={bio}
            onChangeText={setBio}
            style={[styles.input, styles.multiline]}
            multiline
            maxLength={500}
            placeholder="A line or two about you"
            placeholderTextColor={D.muted2}
          />
          <Text style={styles.counter}>{bio.length}/500</Text>

          <FieldLabel>Education</FieldLabel>
          <RNTextInput value={education} onChangeText={setEducation} style={styles.input} maxLength={80} placeholder="Where you study or studied" placeholderTextColor={D.muted2} />

          <FieldLabel>Occupation</FieldLabel>
          <RNTextInput value={occupation} onChangeText={setOccupation} style={styles.input} maxLength={80} placeholder="What you do" placeholderTextColor={D.muted2} />

          <FieldLabel>Location</FieldLabel>
          <SettingsSection>
            <SettingsRow
              icon={<MapPin size={18} color={D.pink} strokeWidth={2.2} />}
              title={locationName || 'Add your location'}
              subtitle={
                locationSource === 'manual'
                  ? 'Set by you, used for nearby discovery'
                  : locationSource === 'gps'
                    ? 'From your phone, used for nearby discovery'
                    : 'Used for nearby discovery'
              }
              onPress={() => { setLocationError(''); setLocationOpen(true); }}
              isLast
            />
          </SettingsSection>

          <FieldLabel>Looking for</FieldLabel>
          <Text style={styles.hint}>What you want from VibeMatch.</Text>
          <ChipPicker options={intentCatalog} selected={intents} onToggle={(value) => toggle(intents, setIntents, value)} />

          <FieldLabel>Interests</FieldLabel>
          <Text style={styles.hint}>Pick at least three.</Text>
          <ChipPicker options={interestCatalog} selected={interests} onToggle={(value) => toggle(interests, setInterests, value)} />

          <FieldLabel>Hobbies</FieldLabel>
          <ChipPicker options={HOBBY_OPTIONS} selected={hobbies} onToggle={(value) => toggle(hobbies, setHobbies, value)} />

          <FieldLabel>Gaming interests</FieldLabel>
          <ChipPicker options={GAMING_OPTIONS} selected={gaming} onToggle={(value) => toggle(gaming, setGaming, value)} />

          <FieldLabel>Profile prompts</FieldLabel>
          <Text style={styles.hint}>Answer up to three. They show on your profile.</Text>
          <SettingsSection>
            {prompts.map((prompt, index) => (
              <View key={prompt.promptKey} style={[styles.promptBlock, index !== prompts.length - 1 && styles.promptBorder]}>
                <View style={styles.promptHeader}>
                  <Text style={styles.promptTitle}>{prompt.promptKey}</Text>
                  <TouchableOpacity onPress={() => setPrompts(prompts.filter((_, i) => i !== index))} accessibilityRole="button" accessibilityLabel="Remove prompt">
                    <X size={16} color={D.muted} strokeWidth={2.4} />
                  </TouchableOpacity>
                </View>
                <RNTextInput
                  value={prompt.answer}
                  onChangeText={(text) => setPrompts(prompts.map((item, i) => (i === index ? { ...item, answer: text } : item)))}
                  style={[styles.input, styles.multiline]}
                  multiline
                  maxLength={300}
                  placeholder="Your answer"
                  placeholderTextColor={D.muted2}
                />
              </View>
            ))}
            {prompts.length < 3 ? (
              <SettingsRow
                icon={<Plus size={18} color={D.pink} strokeWidth={2.4} />}
                title="Add a prompt"
                onPress={() => setPromptPickerOpen(true)}
                isLast
              />
            ) : null}
          </SettingsSection>

          <PrimaryButton label="Save Changes" onPress={() => { void onSave(); }} busy={saving} />
          <TouchableOpacity onPress={() => router.back()} disabled={saving} style={styles.cancelWrap}>
            <Text style={styles.cancel}>Cancel</Text>
          </TouchableOpacity>
        </>
      ) : null}

      <Modal visible={promptPickerOpen} transparent animationType="slide" onRequestClose={() => setPromptPickerOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Choose a prompt</Text>
            {availablePrompts.map((option) => (
              <TouchableOpacity
                key={option}
                style={styles.promptOption}
                onPress={() => { setPrompts([...prompts, { promptKey: option, answer: '' }]); setPromptPickerOpen(false); }}
              >
                <Text style={styles.promptOptionText}>{option}</Text>
              </TouchableOpacity>
            ))}
            {customPromptOpen ? (
              <View style={styles.customPromptWrap}>
                <RNTextInput
                  value={customPrompt}
                  onChangeText={(text) => { setCustomPrompt(text); setCustomPromptError(''); }}
                  style={styles.input}
                  maxLength={MAX_PROMPT_QUESTION_LENGTH}
                  placeholder="Write your question"
                  placeholderTextColor={D.muted2}
                  autoFocus
                />
                <Text style={styles.counter}>{customPrompt.length}/{MAX_PROMPT_QUESTION_LENGTH}</Text>
                {customPromptError ? <Text style={styles.promptError}>{customPromptError}</Text> : null}
                <PrimaryButton label="Add this prompt" onPress={addCustomPrompt} />
              </View>
            ) : (
              <TouchableOpacity
                style={styles.promptOption}
                onPress={() => { setCustomPromptOpen(true); setCustomPromptError(''); }}
              >
                <Text style={styles.promptOptionText}>Write your own question</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={() => { setPromptPickerOpen(false); setCustomPromptOpen(false); setCustomPrompt(''); setCustomPromptError(''); }} style={styles.modalCancel}>
              <Text style={styles.cancel}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={locationOpen} transparent animationType="slide" onRequestClose={() => setLocationOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Update location</Text>
            <TouchableOpacity style={styles.locationButton} onPress={() => { void useCurrentLocation(); }} disabled={locationBusy}>
              {locationBusy ? <ActivityIndicator color={D.pink} /> : <MapPin size={18} color={D.pink} strokeWidth={2.2} />}
              <Text style={styles.locationButtonText}>Use my current location</Text>
            </TouchableOpacity>
            <Text style={styles.modalHint}>or enter a city</Text>
            <RNTextInput
              value={manualCity}
              onChangeText={setManualCity}
              style={styles.input}
              placeholder="e.g. Patna"
              placeholderTextColor={D.muted2}
            />
            {locationError ? <Text accessibilityRole="alert" style={styles.error}>{locationError}</Text> : null}
            <TouchableOpacity style={styles.locationButton} onPress={() => { void saveManualLocation(); }} disabled={locationBusy || !manualCity.trim()}>
              <Text style={styles.locationButtonText}>Save city</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setLocationOpen(false)} style={styles.modalCancel}>
              <Text style={styles.cancel}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  loadingWrap: { alignItems: 'center', paddingVertical: 40 },
  loading: { ...T.small, marginTop: 10 },
  error: { ...T.small, color: '#9D174D', marginVertical: 8, marginHorizontal: 4 },
  hint: { ...T.caption, marginLeft: 4, marginBottom: 2 },
  input: {
    borderWidth: 1.2, borderColor: D.line, borderRadius: R.md, backgroundColor: D.surface,
    paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: D.ink,
  },
  multiline: { minHeight: 88, textAlignVertical: 'top' },
  counter: { ...T.caption, textAlign: 'right', marginTop: 4, marginRight: 4 },
  dobRow: { flexDirection: 'row', gap: 8 },
  dobInput: { flex: 1 },
  dobInputWide: { flex: 1.6 },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 6 },
  photoSlot: {
    width: 96, height: 120, borderRadius: R.md, overflow: 'hidden',
    backgroundColor: D.pink50, alignItems: 'center', justifyContent: 'center',
  },
  photo: { width: '100%', height: '100%' },
  photoPlaceholder: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center', justifyContent: 'center',
  },
  addPhoto: { borderWidth: 1.4, borderStyle: 'dashed', borderColor: D.pink100 },
  addPhotoText: { ...T.caption, color: D.pink600, marginTop: 4, fontWeight: '500' },
  removePhoto: {
    position: 'absolute', top: 4, right: 4, width: 22, height: 22, borderRadius: 11,
    backgroundColor: 'rgba(26,17,25,0.72)', alignItems: 'center', justifyContent: 'center',
  },
  promptBlock: { paddingVertical: 10 },
  promptBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: D.line },
  promptHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  promptTitle: { ...T.rowTitle, flex: 1, paddingRight: 8 },
  cancelWrap: { alignItems: 'center', paddingVertical: 16 },
  cancel: { ...T.small, color: D.muted, fontWeight: '500' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(26,17,25,0.45)', justifyContent: 'center', padding: 22 },
  modalCard: { ...card, padding: 18 },
  modalTitle: { ...T.title, marginBottom: 12 },
  modalHint: { ...T.caption, marginVertical: 10 },
  promptOption: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: D.line },
  promptOptionText: { ...T.body, color: D.ink },
  customPromptWrap: { paddingTop: 12, gap: 6 },
  promptError: { ...T.caption, color: '#B91C1C' },
  locationButton: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12,
    borderWidth: 1.2, borderColor: D.line, borderRadius: R.md, paddingHorizontal: 14, marginTop: 6,
  },
  locationButtonText: { ...T.rowTitle, color: D.pink600 },
  modalCancel: { alignItems: 'center', paddingTop: 14 },
});

import React from 'react';
import { View, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, KeyboardAvoidingView, Platform, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, type Href } from 'expo-router';
import { ArrowLeft, ChevronRight } from 'lucide-react-native';
import { Text } from '../ui/AppText';
import ToggleSwitch from '../ui/ToggleSwitch';
import { D, R, T, card, cardShadow } from '../../constants/design';
import { safeBack, useSafeHardwareBack } from '../../utils/navigation';
import { useKeyboardHeight } from '../../hooks/use-keyboard-height';

/** Shared shell for every Settings screen: header, back handling, scroll body. */
export function SettingsScreen({
  title,
  subtitle,
  children,
  fallback = '/settings' as Href,
  footer,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  fallback?: Href;
  footer?: React.ReactNode;
}) {
  const router = useRouter();
  const keyboardHeight = useKeyboardHeight();
  useSafeHardwareBack(router, fallback);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => safeBack(router, fallback)}
          style={styles.backBtn}
          activeOpacity={0.7}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <ArrowLeft size={21} color={D.ink} strokeWidth={2.2} />
        </TouchableOpacity>
        <Text accessibilityRole="header" style={styles.headerTitle}>{title}</Text>
        <View style={{ width: 40 }} />
      </View>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
      <ScrollView
        contentContainerStyle={[styles.scrollContent, keyboardHeight > 0 && { paddingBottom: 44 + keyboardHeight }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {subtitle ? <Text style={styles.screenSubtitle}>{subtitle}</Text> : null}
        {children}
        {footer}
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function SettingsSection({ title, children, style }: { title?: string; children: React.ReactNode; style?: ViewStyle }) {
  return (
    <View style={style}>
      {title ? <Text style={styles.sectionTitle}>{title}</Text> : null}
      <View style={styles.sectionCard}>{children}</View>
    </View>
  );
}

export function SettingsRow({
  icon,
  title,
  subtitle,
  value,
  onPress,
  isLast,
  destructive,
  disabled,
}: {
  icon?: React.ReactNode;
  title: string;
  subtitle?: string;
  value?: string;
  onPress?: () => void;
  isLast?: boolean;
  destructive?: boolean;
  disabled?: boolean;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={!onPress || disabled}
      activeOpacity={onPress ? 0.7 : 1}
      style={[styles.row, !isLast && styles.rowBorder, disabled && { opacity: 0.5 }]}
      accessibilityRole={onPress ? 'button' : undefined}
    >
      {icon ? (
        <View style={[styles.iconCircle, destructive && { backgroundColor: '#FDECEC' }]}>{icon}</View>
      ) : null}
      <View style={styles.rowTextWrap}>
        <Text style={[styles.rowTitle, destructive && { color: '#B91C1C' }]}>{title}</Text>
        {subtitle ? <Text style={styles.rowSubtitle}>{subtitle}</Text> : null}
      </View>
      {value ? <Text style={styles.rowValue}>{value}</Text> : null}
      {onPress ? <ChevronRight size={18} color={D.muted2} strokeWidth={2} /> : null}
    </TouchableOpacity>
  );
}

export function SettingsToggleRow({
  icon,
  title,
  subtitle,
  value,
  onValueChange,
  isLast,
  busy,
}: {
  icon?: React.ReactNode;
  title: string;
  subtitle?: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  isLast?: boolean;
  busy?: boolean;
}) {
  return (
    <View style={[styles.row, !isLast && styles.rowBorder]}>
      {icon ? <View style={styles.iconCircle}>{icon}</View> : null}
      <View style={styles.rowTextWrap}>
        <Text style={styles.rowTitle}>{title}</Text>
        {subtitle ? <Text style={styles.rowSubtitle}>{subtitle}</Text> : null}
      </View>
      {busy ? <ActivityIndicator color={D.pink} /> : (
        <ToggleSwitch value={value} onValueChange={onValueChange} accessibilityLabel={title} />
      )}
    </View>
  );
}

/** Single-select list used by the Discovery Distance screen. */
export function OptionRadio({
  label,
  selected,
  onPress,
  isLast,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  isLast?: boolean;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.7}
      style={[styles.row, !isLast && styles.rowBorder, { paddingLeft: 4 }]}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
    >
      <View style={[styles.radio, selected && styles.radioSelected]}>
        {selected ? <View style={styles.radioDot} /> : null}
      </View>
      <View style={styles.rowTextWrap}>
        <Text style={[styles.rowTitle, selected && { color: D.pink600 }]}>{label}</Text>
      </View>
    </TouchableOpacity>
  );
}

export function ChipPicker({
  options,
  selected,
  onToggle,
}: {
  options: string[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  return (
    <View style={styles.chipWrap}>
      {options.map((option) => {
        const active = selected.includes(option);
        return (
          <TouchableOpacity
            key={option}
            onPress={() => onToggle(option)}
            activeOpacity={0.8}
            style={[styles.chip, active && styles.chipActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.chipText, active && styles.chipTextActive]}>{option}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export function PrimaryButton({
  label,
  onPress,
  busy,
  disabled,
  tone = 'pink',
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  tone?: 'pink' | 'danger';
}) {
  const inactive = disabled || busy;
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={inactive}
      activeOpacity={0.85}
      style={[
        styles.primaryBtn,
        tone === 'danger' && { backgroundColor: '#B91C1C' },
        inactive && { opacity: 0.45 },
      ]}
      accessibilityRole="button"
    >
      {busy ? <ActivityIndicator color="#FFFFFF" /> : (
        <Text style={styles.primaryBtnText}>{label}</Text>
      )}
    </TouchableOpacity>
  );
}

export function FieldLabel({ children }: { children: React.ReactNode }) {
  return <Text style={styles.fieldLabel}>{children}</Text>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: D.bg },
  flex: { flex: 1 },
  header: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    backgroundColor: D.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: D.line,
  },
  backBtn: {
    width: 40, height: 40, borderRadius: R.pill, alignItems: 'center', justifyContent: 'center',
    backgroundColor: D.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: D.line, ...cardShadow,
  },
  headerTitle: { ...T.screenTitle, flex: 1, textAlign: 'center' },
  scrollContent: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 44 },
  screenSubtitle: { ...T.small, marginBottom: 12, marginHorizontal: 4 },
  // Sentence case at normal weight: the uppercase eyebrow style at 11px with
  // tracking reads as heavy, smudged text on a phone.
  sectionTitle: {
    fontSize: 13, lineHeight: 17, fontWeight: '500', color: D.muted,
    marginTop: 16, marginBottom: 8, marginLeft: 4,
  },
  sectionCard: { ...card, paddingHorizontal: 14, paddingVertical: 2 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 54, paddingVertical: 10 },
  rowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: D.line, marginLeft: 46 },
  iconCircle: {
    width: 34, height: 34, borderRadius: R.sm, backgroundColor: D.pink50,
    alignItems: 'center', justifyContent: 'center', marginRight: 12,
  },
  rowTextWrap: { flex: 1, paddingRight: 10 },
  rowTitle: { ...T.rowTitle, marginBottom: 2 },
  rowSubtitle: { ...T.small, color: D.muted },
  rowValue: { ...T.small, color: D.pink600, fontWeight: '500', marginRight: 6 },
  radio: {
    width: 22, height: 22, borderRadius: 11, borderWidth: 1.8, borderColor: D.line,
    alignItems: 'center', justifyContent: 'center', marginRight: 12,
  },
  radioSelected: { borderColor: D.pink },
  radioDot: { width: 11, height: 11, borderRadius: 6, backgroundColor: D.pink },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 10 },
  chip: {
    paddingHorizontal: 14, paddingVertical: 9, borderRadius: R.pill,
    borderWidth: 1.2, borderColor: D.line, backgroundColor: D.surface,
  },
  chipActive: { borderColor: D.pink, backgroundColor: D.pink50 },
  chipText: { ...T.small, color: D.ink2, fontWeight: '500' },
  chipTextActive: { color: D.pink600 },
  primaryBtn: {
    marginTop: 22, height: 54, borderRadius: R.pill, backgroundColor: D.pink,
    alignItems: 'center', justifyContent: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 15.5, fontWeight: '700', letterSpacing: 0.2 },
  fieldLabel: {
    fontSize: 13, lineHeight: 17, fontWeight: '500', color: D.muted,
    marginTop: 14, marginBottom: 6, marginLeft: 4,
  },
});

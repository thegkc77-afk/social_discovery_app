import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../ui/AppText';
import StickerArt, { STICKERS, type StickerId } from './StickerArt';
import { D, R } from '../../constants/design';

/** The sticker sheet behind the composer button. Art is bundled, so it opens instantly. */
export default function StickerPicker({
  visible,
  onClose,
  onPick,
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (id: StickerId) => void;
}) {
  return (
    <Modal transparent animationType="slide" visible={visible} onRequestClose={onClose}>
      <Pressable style={styles.overlay} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => undefined}>
          <View style={styles.handle} />
          <Text style={styles.title}>Stickers</Text>
          <ScrollView contentContainerStyle={styles.grid} showsVerticalScrollIndicator={false}>
            {STICKERS.map((sticker) => (
              <Pressable
                key={sticker.id}
                onPress={() => onPick(sticker.id)}
                style={({ pressed }) => [styles.cell, pressed && { opacity: 0.6 }]}
                accessibilityRole="button"
                accessibilityLabel={sticker.label}
              >
                <StickerArt id={sticker.id} size={62} />
              </Pressable>
            ))}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: D.surface,
    borderTopLeftRadius: R.xl ?? 22,
    borderTopRightRadius: R.xl ?? 22,
    paddingTop: 8,
    paddingBottom: 24,
    maxHeight: '55%',
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: D.line, marginBottom: 8 },
  title: { fontSize: 15, fontWeight: '700', color: D.ink, paddingHorizontal: 18, marginBottom: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12, paddingBottom: 12 },
  cell: { width: '20%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center' },
});

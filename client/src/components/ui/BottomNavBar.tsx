import React from 'react';
import { View, StyleSheet, Pressable, Platform } from 'react-native';
import { Text } from './AppText';
import { useRouter, usePathname } from 'expo-router';
import { Compass, Heart, MessageSquare, User } from 'lucide-react-native';
import { Colors } from '../../constants/theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * One bar, one icon family, one active rule.
 *
 * Every tab uses the same lucide outline at the same size and stroke weight,
 * and every tab says "selected" the same way: the icon fills and both the icon
 * and the label turn pink. Before this, Matches filled, Chats only changed its
 * outline colour and Explore drew a filled circle with a white glyph, so three
 * tabs looked selected in three different ways and the Chats tab looked dead.
 */
const ICON_SIZE = 22;
const ICON_STROKE = 2;

export default function BottomNavBar() {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();

  const navItems = [
    { name: 'Explore', route: '/explore', icon: Compass },
    { name: 'Matches', route: '/talk-now', icon: Heart },
    { name: 'Chats', route: '/chats', icon: MessageSquare },
    { name: 'Profile', route: '/profile', icon: User },
  ];

  // Android runs edge to edge, so the bar has to clear the navigation bar or
  // gesture area itself. The inset is the real value; the floor covers builds
  // that report zero for it, which left the labels sitting on the nav bar.
  const bottomPad = Math.max(insets.bottom, Platform.OS === 'android' ? 18 : 10);

  return (
    <View style={[styles.container, { paddingBottom: bottomPad }]}>
      {navItems.map((item) => {
        const Icon = item.icon;
        const isActive = (pathname || '').startsWith(item.route);

        return (
          <Pressable
            key={item.route}
            // navigate switches the tab and leaves the other tabs mounted.
            // replace rebuilt the screen, which is why every tab tap used to
            // refire all of its requests.
            onPress={() => router.navigate(item.route as any)}
            style={styles.navButton}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
            accessibilityLabel={item.name}
          >
            <Icon
              size={ICON_SIZE}
              color={isActive ? Colors.pink : Colors.textMuted}
              strokeWidth={ICON_STROKE}
              fill={isActive ? Colors.pink : 'none'}
            />
            <Text style={[styles.navText, isActive ? styles.activeNavText : styles.inactiveNavText]}>
              {item.name}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    backgroundColor: Colors.white,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
    paddingTop: 6,
    justifyContent: 'space-around',
    alignItems: 'center',
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 100,
  },
  navButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: 48,
    gap: 3,
  },
  navText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  activeNavText: {
    color: Colors.pink,
  },
  inactiveNavText: {
    color: Colors.textMuted,
  },
});

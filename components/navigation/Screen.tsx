import { useCallback, useRef, type ReactNode } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { layout, space, useColors } from '@/theme';

export type TopInset = 'stack' | 'tab' | 'home' | 'none';

const TOP: Record<TopInset, number> = {
  stack: layout.topStack,
  tab: layout.topTab,
  home: layout.topHome,
  none: layout.canvasStatusArea,
};

/** Canvas offsets include a 47 pt status area; below the real safe area we apply the remainder. */
export function useTopPadding(kind: TopInset): number {
  const insets = useSafeAreaInsets();
  return insets.top + Math.max(space[8], TOP[kind] - layout.canvasStatusArea);
}

export interface ScreenProps {
  children?: ReactNode;
  top?: TopInset;
  /** Room below content: tab roots (24), a sticky footer (120), else 40 + home indicator. */
  bottom?: 'tabs' | 'footer' | 'none';
  gap?: number;
  gutter?: number;
  scroll?: boolean;
  refresh?: { refreshing: boolean; onRefresh: () => void };
  /** Pinned to the bottom (StickyFooter, tab bar, input bar). */
  overlay?: ReactNode;
  keyboard?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

/** Scrollable screen body with safe-area insets and the canvas gutters (spec §4, §16–17). */
export function Screen({
  children,
  top = 'stack',
  bottom = 'none',
  gap = layout.sectionGap,
  gutter = layout.gutter,
  scroll = true,
  refresh,
  overlay,
  keyboard,
  contentStyle,
  testID,
}: ScreenProps) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const paddingTop = useTopPadding(top);
  // The tab bar takes its own layout space; a sticky footer floats, so content clears it (120).
  const paddingBottom =
    bottom === 'tabs'
      ? space[24]
      : bottom === 'footer'
        ? layout.bottomScrollPad + Math.max(0, insets.bottom - 34)
        : space[40] + insets.bottom;
  const reveal = useRevealFocused(!!keyboard, bottom === 'footer' ? layout.bottomScrollPad : space[24]);
  const content = [{ paddingTop, paddingBottom, paddingHorizontal: gutter, gap, flexGrow: 1 }, contentStyle];
  const body = scroll ? (
    <ScrollView
      {...reveal}
      testID={testID}
      style={styles.fill}
      contentContainerStyle={content}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      refreshControl={
        refresh ? (
          <RefreshControl
            refreshing={refresh.refreshing}
            onRefresh={refresh.onRefresh}
            tintColor={c.muted}
            colors={[c.primary]}
          />
        ) : undefined
      }
    >
      {children}
    </ScrollView>
  ) : (
    <View testID={testID} style={[styles.fill, content]}>
      {children}
    </View>
  );
  const inner = (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      {body}
      {overlay}
    </View>
  );
  if (!keyboard) return inner;
  return (
    // Android too: the app draws edge to edge, so the window does not shrink for the keyboard
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'web' ? undefined : 'padding'}>
      {inner}
    </KeyboardAvoidingView>
  );
}

/** On Android, scrolls the field being typed in clear of the keyboard and of a footer above it. */
function useRevealFocused(enabled: boolean, clearance: number) {
  const ref = useRef<ScrollView>(null);
  const innerViewRef = useRef<View>(null!);
  const offset = useRef(0);
  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = e.nativeEvent.contentOffset.y;
  }, []);
  // The keyboard shrinks this view; before that there is nowhere to scroll to
  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      // First: a browser has no currentlyFocusedInput
      if (!enabled || Platform.OS !== 'android' || !Keyboard.isVisible()) return;
      const viewport = e.nativeEvent.layout.height;
      const field = TextInput.State.currentlyFocusedInput();
      if (!field) return;
      field.measureLayout(
        innerViewRef.current,
        (_x, y, _w, h) => {
          const target = y + h + clearance - viewport;
          if (target > offset.current) ref.current?.scrollTo({ y: target, animated: true });
        },
        // The field is on another screen
        () => {},
      );
    },
    [enabled, clearance],
  );
  return { ref, innerViewRef, onScroll, onLayout, scrollEventThrottle: 16 };
}

const styles = StyleSheet.create({ fill: { flex: 1 } });

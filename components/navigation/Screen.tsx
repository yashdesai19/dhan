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

import { RevealField } from '@/components/ui/Inputs';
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
  /** Room to keep between the box being typed in and the keyboard, for the button under it. */
  revealBelow?: number;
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
  revealBelow = space[24],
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
  const { reveal, ...scrollProps } = useRevealFocused(
    !!keyboard,
    bottom === 'footer' ? layout.bottomScrollPad : revealBelow,
  );
  const content = [{ paddingTop, paddingBottom, paddingHorizontal: gutter, gap, flexGrow: 1 }, contentStyle];
  const body = scroll ? (
    <ScrollView
      {...scrollProps}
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
      <RevealField value={reveal}>{inner}</RevealField>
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
  const viewport = useRef(0);
  const reveal = useCallback(() => {
    // First: a browser has no currentlyFocusedInput
    if (!enabled || Platform.OS !== 'android' || !Keyboard.isVisible()) return;
    const field = TextInput.State.currentlyFocusedInput();
    if (!field) return;
    field.measureLayout(
      innerViewRef.current,
      (_x, y, _w, h) => {
        // On a screen too short for both, the box itself comes before the room under it
        const target = Math.min(y + h + clearance - viewport.current, y - space[32]);
        if (target > offset.current) ref.current?.scrollTo({ y: target, animated: true });
      },
      // The field is on another screen
      () => {},
    );
  }, [enabled, clearance]);
  // The keyboard shrinks this view; before that there is nowhere to scroll to
  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      viewport.current = e.nativeEvent.layout.height;
      reveal();
    },
    [reveal],
  );
  // Moving to the next box with the keyboard already up shrinks nothing
  const onFocused = useCallback(() => requestAnimationFrame(reveal), [reveal]);
  return { ref, innerViewRef, onScroll, onLayout, scrollEventThrottle: 16, reveal: onFocused };
}

const styles = StyleSheet.create({ fill: { flex: 1 } });

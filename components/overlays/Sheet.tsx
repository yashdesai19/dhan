import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from 'react';
import {
  BackHandler,
  Platform,
  StyleSheet,
  View,
  useWindowDimensions,
  type TextInputProps,
} from 'react-native';
import BottomSheet, {
  BottomSheetBackdrop,
  BottomSheetScrollView,
  BottomSheetTextInput,
  BottomSheetView,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { Icon, type IconName } from '@/components/icons/Icon';
import { Button, IconButton } from '@/components/ui/Button';
import { RenderInput, renderPlainInput } from '@/components/ui/Inputs';
import { Text } from '@/components/ui/Text';
import { haptics } from '@/hooks/feedback';
import { layout, radius, size, space, useColors, type ColorName } from '@/theme';

interface SheetApi {
  /** Animate the sheet down, then run `then` (usually a navigation). */
  close: (then?: () => void) => void;
}

const SheetContext = createContext<SheetApi>({ close: (then) => then?.() });
export const useSheet = () => useContext(SheetContext);

/**
 * The sheet library's own input, which lifts the sheet above the keyboard. It breaks in a browser,
 * which moves a field into view by itself.
 */
const renderSheetInput =
  Platform.OS === 'web' ? renderPlainInput : (props: TextInputProps) => <BottomSheetTextInput {...props} />;

interface SheetProps {
  children: ReactNode;
  title?: string;
  /** Screen-reader name of the dialog. */
  label: string;
  /** Replaces the close button in the title row (Filters shows Reset). */
  headerRight?: ReactNode;
  /** For content that can be taller than the screen: it scrolls inside the sheet. */
  scroll?: boolean;
  /** For a sheet shown with SheetOver: called when it is down. Without this it is a route. */
  onClosed?: () => void;
}

/**
 * Bottom sheet (spec §3, §9): radius 28 top corners, 40 × 5 handle, scrim behind. Closes on scrim
 * tap, swipe down and Android back. As the body of a route, closing pops it.
 */
export function Sheet({ children, title, label, headerRight, scroll, onClosed }: SheetProps) {
  const c = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const ref = useRef<BottomSheet>(null);
  const after = useRef<(() => void) | null>(null);

  const close = useCallback((then?: () => void) => {
    after.current = then ?? null;
    ref.current?.close();
  }, []);

  const onClose = useCallback(() => {
    const next = after.current;
    after.current = null;
    if (onClosed) onClosed();
    else if (router.canGoBack()) router.back();
    next?.();
  }, [router, onClosed]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => sub.remove();
  }, [close]);

  const renderBackdrop = useCallback(
    (p: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...p}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        pressBehavior="close"
        opacity={1}
        style={[p.style, { backgroundColor: c.scrim }]}
        accessibilityLabel="Close"
      />
    ),
    [c.scrim],
  );

  const pad = { paddingBottom: Math.max(insets.bottom, layout.sheetPad.bottom) };
  const content = (
    <>
      {title ? (
        <View style={styles.header}>
          <Text variant="sheetTitle" accessibilityRole="header" style={styles.grow}>
            {title}
          </Text>
          {headerRight ?? <IconButton icon="close" accessibilityLabel="Close" onPress={() => close()} />}
        </View>
      ) : null}
      {children}
    </>
  );

  return (
    <SheetContext.Provider value={{ close }}>
      <View style={StyleSheet.absoluteFill}>
        <BottomSheet
          ref={ref}
          index={0}
          enableDynamicSizing
          maxDynamicContentSize={scroll ? Math.round(height * 0.85) : undefined}
          enablePanDownToClose
          onClose={onClose}
          backdropComponent={renderBackdrop}
          backgroundStyle={{
            backgroundColor: c.sheet,
            borderTopLeftRadius: radius.sheet,
            borderTopRightRadius: radius.sheet,
          }}
          handleIndicatorStyle={{
            backgroundColor: c.btnBorder,
            width: size.sheetHandleW,
            height: size.sheetHandleH,
          }}
          handleStyle={{ paddingTop: layout.sheetPad.top }}
          keyboardBehavior="interactive"
          keyboardBlurBehavior="restore"
          // The app draws edge to edge, so Android does not shrink the window for the keyboard
          android_keyboardInputMode="adjustPan"
          accessible={false}
        >
          <RenderInput.Provider value={renderSheetInput}>
            {scroll ? (
              <BottomSheetScrollView
                accessibilityViewIsModal
                accessibilityLabel={label}
                contentContainerStyle={[styles.body, pad]}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                {content}
              </BottomSheetScrollView>
            ) : (
              <BottomSheetView accessibilityViewIsModal accessibilityLabel={label} style={[styles.body, pad]}>
                {content}
              </BottomSheetView>
            )}
          </RenderInput.Provider>
        </BottomSheet>
      </View>
    </SheetContext.Provider>
  );
}

/**
 * A screen with a sheet over it, for picking something without leaving the screen. `sheet` is the
 * open one, or nothing. While it is open, screen readers stay out of the screen behind.
 */
export function SheetOver({ sheet, children }: { sheet: ReactNode; children: ReactNode }) {
  const open = !!sheet;
  return (
    <View style={styles.grow}>
      <View
        style={styles.grow}
        accessibilityElementsHidden={open}
        importantForAccessibility={open ? 'no-hide-descendants' : 'auto'}
      >
        {children}
      </View>
      {sheet}
    </View>
  );
}

interface ConfirmSheetProps {
  icon: IconName;
  tone?: 'danger' | 'neutral';
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  loading?: boolean;
  /** Shown between the message and the buttons, e.g. a field that confirms the action. */
  children?: ReactNode;
}

/** Icon circle, title, body and two stacked buttons (Delete, Sign out). */
export function ConfirmSheet({
  icon,
  tone = 'danger',
  title,
  body,
  confirmLabel,
  cancelLabel = 'Cancel',
  onConfirm,
  loading,
  children,
}: ConfirmSheetProps) {
  const c = useColors();
  const { close } = useSheet();
  const circle: { bg: ColorName; fg: ColorName } =
    tone === 'danger' ? { bg: 'expenseSoft', fg: 'expense' } : { bg: 'soft', fg: 'ink' };
  useEffect(() => {
    if (tone === 'danger') haptics.warning();
  }, [tone]);
  return (
    <>
      <View style={styles.confirm}>
        <View style={[styles.confirmIcon, { backgroundColor: c[circle.bg] }]}>
          <Icon name={icon} size={26} color={circle.fg} />
        </View>
        <Text variant="sheetTitle" align="center" accessibilityRole="header" style={styles.confirmTitle}>
          {title}
        </Text>
        <Text variant="body" color="muted" align="center" style={styles.confirmBody}>
          {body}
        </Text>
      </View>
      {children}
      <Button
        label={confirmLabel}
        kind={tone === 'danger' ? 'danger' : 'primary'}
        onPress={onConfirm}
        loading={loading}
      />
      <Button label={cancelLabel} kind="secondary" onPress={() => close()} />
    </>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.sheetPad.side, gap: layout.sheetPad.gap, paddingTop: space[8] },
  header: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  grow: { flex: 1 },
  confirm: { alignItems: 'center', gap: space[10], paddingTop: space[6] },
  confirmIcon: {
    width: size.confirmIcon,
    height: size.confirmIcon,
    borderRadius: size.confirmIcon / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmTitle: { paddingTop: space[4] },
  confirmBody: { maxWidth: 300 },
});

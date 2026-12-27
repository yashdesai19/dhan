import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Icon, IconButton, SegmentedControl, Text, Touchable, type IconName } from '@/components';
import { hitSlop, iconSize, radius, size, space, useColors } from '@/theme';
import { useEntryDraftStore } from '@/store/drafts';
import type { Account, Category, ID } from '@/types/domain';
import { fixDraftIds } from '@/utils/entry';

export type EntryKind = 'expense' | 'income' | 'transfer';

const ROUTES: Record<EntryKind, string> = {
  expense: '/add/expense',
  income: '/add/income',
  transfer: '/add/transfer',
};

/** Close button + Expense / Income / Transfer switcher (router.replace, never stacks; spec §2). */
export function EntryHeader({ kind }: { kind: EntryKind }) {
  const router = useRouter();
  return (
    <View style={styles.header}>
      <IconButton icon="close" accessibilityLabel="Close" onPress={() => router.back()} />
      <SegmentedControl
        large
        style={styles.grow}
        accessibilityLabel="Entry type"
        value={kind}
        onChange={(k) => {
          if (k !== kind) router.replace(ROUTES[k]);
        }}
        options={[
          { value: 'expense', label: 'Expense' },
          { value: 'income', label: 'Income' },
          { value: 'transfer', label: 'Transfer' },
        ]}
      />
      <View style={styles.spacer} />
    </View>
  );
}

/** 40 pt bordered pill: account, date, note (Add expense, Add income, Transfer). */
export function EntryPill({
  label,
  icon,
  chevron,
  onPress,
  accessibilityHint,
}: {
  label: string;
  icon?: IconName;
  chevron?: boolean;
  onPress?: () => void;
  accessibilityHint?: string;
}) {
  const c = useColors();
  return (
    <Touchable
      onPress={onPress}
      hitSlop={hitSlop}
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      style={[styles.pill, { backgroundColor: c.surface, borderColor: c.line }]}
    >
      {icon ? <Icon name={icon} size={iconSize.md} color="primary" strokeWidth={1.8} /> : null}
      <Text variant="meta" weight="medium" numberOfLines={1} style={styles.pillText}>
        {label}
      </Text>
      {chevron ? <Icon name="chevD" size={iconSize.sm} color="muted" strokeWidth={2} /> : null}
    </Touchable>
  );
}

/** Picks the next account in the list (Add to goal has no picker of its own). */
export function nextAccount(
  accounts: readonly Account[],
  currentId: string,
  skip?: string,
): Account | undefined {
  const list = accounts.filter((a) => !a.archived && a.id !== skip);
  const i = list.findIndex((a) => a.id === currentId);
  return list[(i + 1) % Math.max(1, list.length)];
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  grow: { flex: 1 },
  spacer: { width: size.iconButton },
  pill: {
    height: size.small,
    paddingHorizontal: space[12],
    borderRadius: radius.chip,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[6],
    maxWidth: '100%',
  },
  pillText: { flexShrink: 1 },
});

/**
 * Entry drafts start from the demo's sample ids ('hdfc', 'food'), which a real user doesn't have.
 * Keeps the draft on accounts and categories that exist, starting in the book on show.
 */
export function useValidDraftIds(
  accounts: readonly Account[],
  categories: readonly Category[],
  activeBookId?: ID,
) {
  const draft = useEntryDraftStore((s) => s.draft);
  const patch = useEntryDraftStore((s) => s.patch);
  useEffect(() => {
    const fix = fixDraftIds(draft, accounts, categories, activeBookId);
    // Writing an unchanged draft again would loop this effect
    if (Object.keys(fix).length > 0) patch(fix);
  }, [accounts, categories, activeBookId, draft, patch]);
}

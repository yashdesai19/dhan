// Split expense with all five methods: Equal, Exact, Percent, Shares, Item-wise (spec §14).
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';

import {
  AmountInput,
  AvatarStack,
  Banner,
  Button,
  CheckboxBox,
  Divider,
  EmptyState,
  ListCard,
  Screen,
  SectionLabel,
  SegmentedControl,
  SelectRow,
  Stepper,
  StickyFooter,
  Text,
  TextField,
  TopBar,
  Touchable,
} from '@/components';
import { useAddGroupExpense } from '@/data/queries';
import { undo } from '@/data/queries/actions';
import { useMoneyData } from '@/features/shared/hooks';
import { LoadError } from '@/features/shared/LoadError';
import { runUndo } from '@/features/shared/undo';
import { useSplitDraftStore } from '@/store/drafts';
import { useToastStore } from '@/store/ui';
import { fonts, radius, size, space, textVariants, useColors } from '@/theme';
import type { ID, SplitMethod } from '@/types/domain';
import { inrExact } from '@/utils/format';
import { amountValue, cleanAmount } from '@/utils/keypad';
import { computeShares, evenPercents, sumShares } from '@/utils/splits';
import { ME, useSplits } from './useSplits';

const METHODS: { value: SplitMethod; label: string }[] = [
  { value: 'equal', label: 'Equal' },
  { value: 'exact', label: 'Exact' },
  { value: 'percent', label: 'Percent' },
  { value: 'shares', label: 'Shares' },
  // Item-wise needs a way to add and edit items before it can be offered
];

function MemberHead({ initials, name }: { initials: string; name: string }) {
  const c = useColors();
  return (
    <>
      <View style={[styles.mini, { backgroundColor: c.soft }]}>
        <Text variant="caption" weight="semibold">
          {initials}
        </Text>
      </View>
      <Text variant="body" weight="medium" style={styles.grow}>
        {name}
      </Text>
    </>
  );
}

function SmallInput({
  value,
  onChange,
  label,
  suffix,
  prefix,
  decimals,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  suffix?: string;
  prefix?: string;
  decimals?: boolean;
}) {
  const c = useColors();
  return (
    <View style={[styles.smallInput, { borderColor: c.line, backgroundColor: c.surface }]}>
      {prefix ? (
        <Text variant="body" color="muted">
          {prefix}
        </Text>
      ) : null}
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        keyboardType={decimals ? 'decimal-pad' : 'number-pad'}
        selectionColor={c.primary}
        style={[styles.smallInputText, { color: c.ink }]}
      />
      {suffix ? (
        <Text variant="body" color="muted">
          {suffix}
        </Text>
      ) : null}
    </View>
  );
}

export function AddSplitScreen() {
  const c = useColors();
  const params = useLocalSearchParams<{
    amount: string;
    title: string;
    groupId: string;
    accountId: string;
    replacesId: string;
  }>();
  const s = useSplits();
  const { accounts, transactions } = useMoneyData('all');
  const draft = useSplitDraftStore((x) => x.draft);
  const patch = useSplitDraftStore((x) => x.patch);
  const reset = useSplitDraftStore((x) => x.reset);
  const restore = useSplitDraftStore((x) => x.restore);
  const add = useAddGroupExpense();
  const show = useToastStore((x) => x.show);
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (params.amount || params.title || params.groupId) {
      reset({
        ...(params.amount ? { amount: cleanAmount(params.amount) } : null),
        ...(params.title ? { title: params.title } : null),
        ...(params.groupId ? { groupId: params.groupId } : null),
        ...(params.accountId ? { accountId: params.accountId } : null),
        ...(params.replacesId ? { replacesId: params.replacesId } : null),
      });
    }
    return () => {
      // Left without saving: the next split must not take that expense's place
      if (useSplitDraftStore.getState().draft.replacesId) reset();
    };
    // Initialise once from the route params.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const group = s.groups.find((g) => g.id === draft.groupId) ?? s.groups[0];
  const memberIds = useMemo<ID[]>(() => group?.memberIds ?? [ME], [group]);
  const amount = amountValue(draft.amount);
  // Someone who isn't in the group chosen since can't have paid for it
  const paidBy = memberIds.includes(draft.paidBy) ? draft.paidBy : ME;
  const percents = useMemo(() => {
    const even = evenPercents(memberIds);
    return Object.fromEntries(memberIds.map((id) => [id, draft.percent[id] ?? String(even[id])]));
  }, [draft.percent, memberIds]);
  const parts = useMemo(
    () => Object.fromEntries(memberIds.map((id) => [id, draft.shares[id] ?? 1])),
    [draft.shares, memberIds],
  );

  const shares = useMemo(
    () =>
      computeShares(draft.method, {
        amount,
        memberIds,
        included: draft.included,
        exact: Object.fromEntries(memberIds.map((id) => [id, amountValue(draft.exact[id] ?? '')])),
        percent: Object.fromEntries(memberIds.map((id) => [id, Number(percents[id])])),
        shares: parts,
        items: draft.items,
      }),
    [draft.method, draft.included, draft.exact, draft.items, percents, parts, amount, memberIds],
  );
  const assigned = sumShares(shares);
  const ok = amount > 0 && assigned === amount;
  const nIncluded = memberIds.filter((id) => shares[id] && (shares[id] ?? 0) > 0).length;
  const name = (id: ID) => (id === ME ? 'You' : s.person(id).name);
  // When you paid, the money left one of your accounts
  const live = accounts.filter((a) => !a.archived);
  const payFrom = paidBy === ME ? (live.find((a) => a.id === draft.accountId) ?? live[0]) : undefined;
  const replaced = payFrom && transactions.find((t) => t.id === draft.replacesId);

  const save = () => {
    setError(null);
    if (!group) return;
    const snapshot = draft;
    add.mutate(
      {
        groupId: group.id,
        title: draft.title.trim() || 'Split expense',
        amount,
        paidBy,
        method: draft.method,
        shares,
        accountId: payFrom?.id,
        replacesId: replaced?.id,
      },
      {
        onSuccess: (ge) => {
          reset();
          // Close the form first: pushing while it is still open puts the group on top of it,
          // and Back then returns to an empty form
          router.dismissTo('/(tabs)');
          router.push(`/splits/${group.id}`);
          show({
            message: `Split saved in ${group.name}`,
            actionLabel: 'Undo',
            placement: 'footer',
            onAction: () =>
              runUndo(async () => {
                const back = await undo.groupExpense(qc, ge, replaced);
                restore({ ...snapshot, replacesId: back?.id });
                router.push('/add/split');
              }),
          });
        },
        onError: (e) => setError(e.message),
      },
    );
  };

  const cyclePayer = () => {
    const i = memberIds.indexOf(paidBy);
    patch({ paidBy: memberIds[(i + 1) % memberIds.length] ?? ME });
  };
  const cycleAccount = () => {
    const i = live.findIndex((a) => a.id === payFrom?.id);
    const next = live[(i + 1) % Math.max(1, live.length)];
    if (next) patch({ accountId: next.id });
  };
  const cycleGroup = () => {
    const i = s.groups.findIndex((g) => g.id === group?.id);
    const next = s.groups[(i + 1) % Math.max(1, s.groups.length)];
    if (next) patch({ groupId: next.id });
  };

  const panel = (() => {
    switch (draft.method) {
      case 'equal':
        return memberIds.map((id) => {
          const on = draft.included[id] ?? true;
          return (
            <Touchable
              key={id}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${name(id)}, ${inrExact(shares[id] ?? 0)}`}
              onPress={() => patch({ included: { ...draft.included, [id]: !on } })}
              style={styles.memberRow}
            >
              <CheckboxBox checked={on} />
              <MemberHead initials={s.person(id).initials} name={name(id)} />
              <Text variant="body" weight="semibold" tabular color={on ? 'ink' : 'muted'}>
                {inrExact(shares[id] ?? 0)}
              </Text>
            </Touchable>
          );
        });
      case 'exact':
        return memberIds.map((id) => (
          <View key={id} style={styles.memberRow}>
            <MemberHead initials={s.person(id).initials} name={name(id)} />
            <SmallInput
              prefix="₹"
              decimals
              label={`Amount for ${name(id)}`}
              value={draft.exact[id] ?? ''}
              onChange={(v) => patch({ exact: { ...draft.exact, [id]: cleanAmount(v) } })}
            />
          </View>
        ));
      case 'percent':
        return memberIds.map((id) => (
          <View key={id} style={styles.memberRow}>
            <MemberHead initials={s.person(id).initials} name={name(id)} />
            <SmallInput
              suffix="%"
              label={`Percent for ${name(id)}`}
              value={percents[id] ?? ''}
              onChange={(v) =>
                patch({ percent: { ...draft.percent, [id]: v.replace(/[^\d]/g, '').slice(0, 3) } })
              }
            />
            <Text variant="small" color="muted" tabular style={styles.amountCol}>
              {inrExact(shares[id] ?? 0)}
            </Text>
          </View>
        ));
      case 'shares':
        return memberIds.map((id) => (
          <View key={id} style={styles.memberRow}>
            <MemberHead initials={s.person(id).initials} name={name(id)} />
            <Stepper
              label={`shares for ${name(id)}`}
              value={parts[id] ?? 0}
              onChange={(v) => patch({ shares: { ...draft.shares, [id]: v } })}
            />
            <Text variant="small" color="muted" tabular style={styles.amountCol}>
              {inrExact(shares[id] ?? 0)}
            </Text>
          </View>
        ));
      case 'itemwise':
        return (
          <View>
            {draft.items.map((it, i) => (
              <View key={it.id}>
                {i > 0 ? <Divider /> : null}
                <View style={styles.item}>
                  <View style={styles.between}>
                    <Text variant="body" weight="medium">
                      {it.title}
                    </Text>
                    <Text variant="body" weight="semibold" tabular>
                      {inrExact(it.amount)}
                    </Text>
                  </View>
                  <View style={styles.itemPeople}>
                    <AvatarStack
                      size="xs"
                      people={it.memberIds.map((id) => ({
                        initials: s.person(id).initials,
                        tone: s.person(id).avatarTone,
                      }))}
                    />
                    <Text variant="meta" color="muted">
                      {`${it.memberIds.length === memberIds.length ? `All ${it.memberIds.length}` : it.memberIds.map(name).join(' and ')} · ${inrExact(it.amount / it.memberIds.length)} each`}
                    </Text>
                  </View>
                </View>
              </View>
            ))}
          </View>
        );
    }
  })();

  if (!s.loading && !group) {
    return (
      <Screen>
        <TopBar variant="modal" title="Split expense" />
        {s.failed ? (
          <LoadError what="your groups" onRetry={s.refetch} />
        ) : (
          <EmptyState
            icon="users"
            title="Start with a group"
            body="Add the people you share costs with. Then you can split any expense with them."
          >
            <Button label="New group" size="sm" onPress={() => router.push('/splits/new')} />
          </EmptyState>
        )}
      </Screen>
    );
  }

  return (
    <Screen
      bottom="footer"
      gap={space[18]}
      keyboard
      overlay={
        <StickyFooter>
          <Button
            label={
              amount === 0
                ? 'Enter an amount'
                : nIncluded === 0 && draft.method === 'equal'
                  ? 'Pick at least one person'
                  : 'Save split'
            }
            disabled={!ok || !group}
            loading={add.isPending}
            onPress={save}
          />
        </StickyFooter>
      }
    >
      <TopBar variant="modal" title="Split expense" />
      <View style={styles.amount}>
        <AmountInput
          centered
          accessibilityLabel="Total amount"
          value={draft.amount}
          onChange={(v) => patch({ amount: v })}
        />
      </View>
      <TextField
        label="What was it for?"
        value={draft.title}
        onChangeText={(title) => patch({ title })}
        placeholder="Beach villa · 2 nights"
      />
      <ListCard>
        <SelectRow label="Paid by" value={name(paidBy)} icon="user" onPress={cyclePayer} />
        {payFrom && <SelectRow label="Paid from" value={payFrom.name} icon="bank" onPress={cycleAccount} />}
        <SelectRow label="Group" value={group?.name ?? ''} icon="users" onPress={cycleGroup} />
      </ListCard>
      {replaced ? (
        <Banner icon="info" tone="neutral">
          {`This takes the place of your ${inrExact(replaced.amount)} expense “${replaced.title}”, so the money isn’t counted twice.`}
        </Banner>
      ) : null}
      <View style={styles.gap10}>
        <SectionLabel>Split</SectionLabel>
        <SegmentedControl
          compact
          accessibilityLabel="Split method"
          value={draft.method}
          onChange={(method) => patch({ method })}
          options={METHODS}
        />
      </View>
      <View style={[styles.panel, { backgroundColor: c.surface, borderColor: c.line }]}>{panel}</View>
      <Text
        variant="small"
        weight="semibold"
        tabular
        align="center"
        color={ok ? 'income' : 'expense'}
        accessibilityLiveRegion="polite"
      >
        {`${inrExact(assigned)} of ${inrExact(amount)} assigned${ok ? ' ✓' : ''}`}
      </Text>
      {error ? (
        <Banner icon="alert" tone="error">
          {error}
        </Banner>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  amount: { alignItems: 'center' },
  gap10: { gap: space[10] },
  panel: {
    borderWidth: 1,
    borderRadius: radius.card,
    paddingVertical: space[6],
    paddingHorizontal: space[16],
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    paddingVertical: space[8],
    minHeight: 52,
  },
  mini: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1 },
  smallInput: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    height: size.touch,
    borderRadius: radius.chip,
    borderWidth: 1,
    paddingHorizontal: space[12],
    minWidth: 80,
  },
  smallInputText: {
    fontFamily: fonts.semibold,
    fontSize: textVariants.body.fontSize,
    minWidth: 40,
    textAlign: 'right',
    padding: 0,
  },
  amountCol: { width: 80, textAlign: 'right' },
  item: { gap: space[8], paddingVertical: space[12] },
  itemPeople: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
});

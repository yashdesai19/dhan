import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';

import {
  Banner,
  Button,
  Card,
  ChipGroup,
  ListCard,
  Money,
  ProgressBar,
  SelectRow,
  Sheet,
  Text,
  TextField,
  useSheet,
} from '@/components';
import { useAccounts, useAddToGoal, useGoals } from '@/data/queries';
import { undo } from '@/data/queries/actions';
import { nextAccount } from '@/features/entry/EntryParts';
import { useToday } from '@/features/shared/hooks';
import { LoadError } from '@/features/shared/LoadError';
import { runUndo } from '@/features/shared/undo';
import { useToastStore } from '@/store/ui';
import { space } from '@/theme';
import type { Goal, ID } from '@/types/domain';
import { inr, inrExact, percent } from '@/utils/format';
import { goalProgress } from '@/utils/goals';
import { rupeeText, rupeeValue } from '@/utils/keypad';

function Body({ g }: { g: Goal }) {
  const { today } = useToday();
  const { close } = useSheet();
  const qc = useQueryClient();
  const accounts = useAccounts().data ?? [];
  const add = useAddToGoal();
  const show = useToastStore((s) => s.show);
  const p = goalProgress(g, today);
  const suggested = p.monthly;
  const [amount, setAmount] = useState(suggested);
  /** What is typed for an amount of the user's own; null while a preset is used. */
  const [custom, setCustom] = useState<string | null>(null);
  const [chosenId, setAccountId] = useState<ID | null>(null);
  const live = accounts.filter((a) => !a.archived);
  const accountId = live.some((a) => a.id === chosenId) ? chosenId! : (live[0]?.id ?? '');

  const presets = Array.from(new Set([5000, 10000, suggested].filter((v) => v > 0))).sort((a, b) => a - b);
  const after = p.saved + amount;
  const acct = accounts.find((a) => a.id === accountId);

  return (
    <>
      <View style={styles.center}>
        <Money amount={amount} size="lg" exact />
      </View>
      <ChipGroup
        options={[
          ...presets.map((v) => ({ value: String(v), label: inr(v) })),
          { value: 'custom', label: 'Custom' },
        ]}
        selected={[custom === null ? String(amount) : 'custom']}
        onChange={([v]) => {
          if (v === 'custom') setCustom(amount ? rupeeText(amount) : '');
          else if (v) {
            setCustom(null);
            setAmount(Number(v));
          }
        }}
      />
      {custom === null ? null : (
        <TextField
          label="Amount"
          value={custom}
          onChangeText={(v) => {
            const text = rupeeText(v);
            setCustom(text);
            setAmount(rupeeValue(text));
          }}
          keyboardType="decimal-pad"
          autoFocus
        />
      )}
      <ListCard>
        <SelectRow
          label="From"
          value={acct?.name ?? ''}
          icon="bank"
          onPress={() => setAccountId(nextAccount(accounts, accountId)?.id ?? accountId)}
        />
      </ListCard>
      <Card gap={space[10]}>
        <View style={styles.between}>
          <Text variant="small">After this</Text>
          <Text variant="small" tabular>
            <Text variant="small" weight="semibold">
              {inr(after)}
            </Text>
            <Text variant="small" color="muted">{` / ${inr(g.target)}`}</Text>
          </Text>
        </View>
        <ProgressBar value={percent(after, g.target)} height={8} />
      </Card>
      {add.error ? (
        <Banner icon="alert" tone="error">
          {add.error.message}
        </Banner>
      ) : null}
      <Button
        label={`Add ${inrExact(amount)}`}
        disabled={amount <= 0}
        loading={add.isPending}
        onPress={() =>
          add.mutate(
            { goalId: g.id, amount, accountId },
            {
              onSuccess: (c) =>
                close(() =>
                  show({
                    message: `${inrExact(c.amount)} added to ${g.name}`,
                    actionLabel: 'Undo',
                    placement: 'footer',
                    onAction: () =>
                      runUndo(async () => {
                        await undo.goalContribution(qc, g.id, c.id);
                        router.push(`/goals/${g.id}/add`);
                      }),
                  }),
                ),
            },
          )
        }
      />
    </>
  );
}

export function AddToGoalSheet() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const goals = useGoals();
  const g = goals.data?.find((x) => x.id === id);
  return (
    <Sheet title={`Add to ${g?.name ?? 'goal'}`} label="Add money to goal">
      {g ? (
        <Body key={g.id} g={g} />
      ) : goals.isLoadingError ? (
        <LoadError what="this goal" onRetry={() => void goals.refetch()} />
      ) : goals.isPending ? null : (
        <Text variant="small" color="muted">
          This goal is gone. It may have been removed.
        </Text>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', paddingVertical: space[6] },
  between: { flexDirection: 'row', justifyContent: 'space-between' },
});

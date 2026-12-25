import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';

import {
  Banner,
  Button,
  ChipGroup,
  ListCard,
  ListRow,
  Money,
  Sheet,
  Stepper,
  Text,
  TextField,
  Toggle,
  useSheet,
} from '@/components';
import { useBudgets, useRemoveCategoryBudget, useSetCategoryBudget } from '@/data/queries';
import { useMoneyData, useScopedHistory, useToday } from '@/features/shared/hooks';
import { LoadError } from '@/features/shared/LoadError';
import { useToastStore } from '@/store/ui';
import { space } from '@/theme';
import type { Category, ID, MonthKey } from '@/types/domain';
import { threeMonthAverage } from '@/utils/budget';
import { PERSONAL_BOOK_ID, categoriesOf } from '@/utils/categories';
import { inr } from '@/utils/format';
import { rupeeText, rupeeValue } from '@/utils/keypad';

interface BodyProps {
  categoryId: ID;
  month: MonthKey;
  /** For a new budget: the categories to choose from. */
  choices?: Category[];
  setCategoryId: (id: ID) => void;
}

function Body({ categoryId, month, choices, setCategoryId }: BodyProps) {
  const { close } = useSheet();
  const { today, month: current } = useToday();
  const money = useMoneyData('personal');
  const budgets = useBudgets();
  const history = useScopedHistory('personal');
  const setBudget = useSetCategoryBudget(month);
  const remove = useRemoveCategoryBudget(month);
  const show = useToastStore((s) => s.show);

  const existing = budgets.data
    ?.find((b) => b.month === month)
    ?.categories.find((c) => c.categoryId === categoryId);
  const avg = useMemo(
    () => threeMonthAverage(history.data ?? [], money.transactions, categoryId, current, today),
    [history.data, money.transactions, categoryId, current, today],
  );
  const base = existing?.limit ?? (Math.max(500, Math.round(avg / 500) * 500) || 3000);
  const [limit, setLimit] = useState(base);
  const [rollover, setRollover] = useState(existing?.rollover ?? false);
  // Switched off is kept as 100: only the end of the budget is told
  const [warn, setWarn] = useState((existing?.warnAtPercent ?? 90) < 100);
  /** What is typed for an amount of the user's own; null while a preset or the stepper is used. */
  const [custom, setCustom] = useState<string | null>(null);
  const presets = [base, base + 500, base + 1000];
  const cat = money.categories.find((c) => c.id === categoryId);

  return (
    <>
      {choices ? (
        <ChipGroup
          wrap={false}
          bleed={space[20]}
          options={choices.map((c) => ({ value: c.id, label: c.short }))}
          selected={[categoryId]}
          onChange={([v]) => v && setCategoryId(v)}
        />
      ) : null}
      <Stepper
        large
        label={`${cat?.short ?? ''} budget`}
        value={limit}
        step={500}
        min={500}
        onChange={(v) => {
          setCustom(null);
          setLimit(v);
        }}
        renderValue={(v) => <Money amount={v} size="hero" />}
      />
      {avg > 0 ? (
        <Text variant="small" color="muted" align="center">
          {`You usually spend about ${inr(avg)} a month on this`}
        </Text>
      ) : null}
      <ChipGroup
        options={[
          ...presets.map((p) => ({ value: String(p), label: inr(p) })),
          { value: 'custom', label: 'Custom' },
        ]}
        selected={[custom === null ? String(limit) : 'custom']}
        onChange={([v]) => {
          if (v === 'custom') setCustom(rupeeText(limit));
          else if (v) {
            setCustom(null);
            setLimit(Number(v));
          }
        }}
      />
      {custom === null ? null : (
        <TextField
          label="Monthly limit"
          value={custom}
          onChangeText={(v) => {
            const text = rupeeText(v);
            setCustom(text);
            setLimit(rupeeValue(text));
          }}
          keyboardType="decimal-pad"
          autoFocus
        />
      )}
      <ListCard>
        <ListRow
          title="Roll over what’s left"
          subtitle="Unused money is added to next month’s budget."
          pad={14}
          trailing={<Toggle value={rollover} onChange={setRollover} accessibilityLabel="Roll over" />}
        />
        <ListRow
          title="Warn me at 90%"
          subtitle="A quiet heads-up before you go over."
          pad={14}
          trailing={<Toggle value={warn} onChange={setWarn} accessibilityLabel="Warn at 90%" />}
        />
      </ListCard>
      {(setBudget.error ?? remove.error) ? (
        <Banner icon="alert" tone="error">
          {(setBudget.error ?? remove.error)?.message}
        </Banner>
      ) : null}
      <Button
        label="Save budget"
        loading={setBudget.isPending}
        disabled={limit <= 0}
        onPress={() =>
          setBudget.mutate(
            { categoryId, limit, rollover, warnAtPercent: warn ? 90 : 100 },
            {
              onSuccess: () =>
                close(() => show({ message: `${cat?.short ?? ''} budget set to ${inr(limit)}` })),
            },
          )
        }
      />
      {existing ? (
        <View style={styles.center}>
          <Button
            label="Remove this budget"
            kind="ghost"
            size="sm"
            loading={remove.isPending}
            onPress={() =>
              remove.mutate(categoryId, {
                onSuccess: () =>
                  close(() => {
                    router.navigate('/budget');
                    show({ message: `${cat?.short ?? ''} budget removed` });
                  }),
              })
            }
            style={styles.remove}
          />
        </View>
      ) : null}
    </>
  );
}

export function EditBudgetSheet() {
  const params = useLocalSearchParams<{ category: string; month?: string }>();
  const { month: current } = useToday();
  const month = params.month ?? current;
  const isNew = !params.category || params.category === 'new';
  const { categories, loading } = useMoneyData('personal');
  const budgets = useBudgets();
  const history = useScopedHistory('personal');
  // The limit offered comes from past spending, so it waits for all of it
  const waiting = loading || budgets.isPending || history.isPending;
  const [categoryId, setCategoryId] = useState(isNew ? '' : params.category);
  const planned = budgets.data?.find((b) => b.month === month)?.categories ?? [];
  const choices = categoriesOf(categories, PERSONAL_BOOK_ID, 'expense').filter(
    (c) => c.id === categoryId || !planned.some((p) => p.categoryId === c.id),
  );
  // A new budget starts on the first category without one, and stays there once it is saved
  if (!categoryId && choices[0] && !budgets.isPending) setCategoryId(choices[0].id);
  const name = categories.find((c) => c.id === categoryId)?.short ?? '';
  return (
    <Sheet title={isNew ? 'New budget' : `${name} budget`} label="Edit budget" scroll>
      {budgets.isLoadingError ? (
        <LoadError what="your budgets" onRetry={() => void budgets.refetch()} />
      ) : categoryId && !waiting ? (
        <Body
          key={categoryId}
          categoryId={categoryId}
          month={month}
          choices={isNew ? choices : undefined}
          setCategoryId={setCategoryId}
        />
      ) : waiting ? null : (
        <Text variant="small" color="muted">
          Every Personal category has a budget this month. Add a category first, or change a budget you have.
        </Text>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center' },
  remove: { alignSelf: 'center' },
});

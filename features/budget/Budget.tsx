import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import {
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  IconButton,
  IconTile,
  ListCard,
  Money,
  ProgressBar,
  Screen,
  Skeleton,
  Text,
  Touchable,
} from '@/components';
import { useBudgets, useRecurring, useReplaceBudget } from '@/data/queries';
import { useActiveBook, useMoneyData, useScopedHistory, useToday } from '@/features/shared/hooks';
import { LoadError } from '@/features/shared/LoadError';
import { useToastStore } from '@/store/ui';
import { iconSize, space } from '@/theme';
import { PERSONAL_BOOK_ID } from '@/utils/books';
import { monthBudget, suggestBudget, topByAverage, type CategoryBudgetStatus } from '@/utils/budget';
import { categoriesOf } from '@/utils/categories';
import { dayMonth, monthName, monthOf, monthYear, shiftMonth } from '@/utils/dates';
import { inr, inrExact, listNames, plural } from '@/utils/format';

function MonthSwitch({
  month,
  current,
  onChange,
}: {
  month: string;
  current: string;
  onChange: (m: string) => void;
}) {
  return (
    <View style={styles.monthRow}>
      <IconButton
        variant="bare"
        icon="chevL"
        accessibilityLabel="Previous month"
        onPress={() => onChange(shiftMonth(month, -1))}
      />
      <Text variant="small" weight="medium">
        {month.slice(0, 4) === current.slice(0, 4) ? monthName(month, true) : monthYear(month)}
      </Text>
      <IconButton
        variant="bare"
        icon="chevR"
        accessibilityLabel="Next month"
        onPress={() => onChange(shiftMonth(month, 1))}
      />
    </View>
  );
}

function CategoryRow({
  s,
  name,
  icon,
  note,
  onPress,
}: {
  s: CategoryBudgetStatus;
  name: string;
  icon: Parameters<typeof IconTile>[0]['icon'];
  note: string;
  onPress: () => void;
}) {
  const warn = s.tone !== 'ok';
  return (
    <Touchable
      onPress={onPress}
      style={styles.catRow}
      accessibilityLabel={`${name}, ${inr(s.spent)} of ${inr(s.limit)}, ${note}`}
      accessibilityHint="Opens category budget"
    >
      <View style={styles.catHead}>
        <IconTile icon={icon} tone={warn ? 'warn' : 'neutral'} size="md" />
        <Text variant="body" weight="medium" style={styles.grow}>
          {name}
        </Text>
        <Text variant="small" tabular>
          <Text variant="small" weight="semibold">
            {inr(s.spent)}
          </Text>
          <Text variant="small" color="muted">{` / ${inr(s.limit)}`}</Text>
        </Text>
      </View>
      <ProgressBar value={s.pct} tone={s.tone === 'over' ? 'expense' : warn ? 'warn' : 'primary'} />
      <Text
        variant="caption"
        weight={warn ? 'medium' : 'regular'}
        color={s.tone === 'over' ? 'expense' : warn ? 'warnText' : 'muted'}
      >
        {note}
      </Text>
    </Touchable>
  );
}

export function BudgetScreen() {
  const router = useRouter();
  const { today, month: current } = useToday();
  const [month, setMonth] = useState(current);
  const money = useMoneyData('personal');
  const { id: book } = useActiveBook();
  const budgets = useBudgets();
  const history = useScopedHistory('personal');
  const recurring = useRecurring();
  const replace = useReplaceBudget(month);
  const show = useToastStore((s) => s.show);

  const status = useMemo(
    () => monthBudget(budgets.data, money.transactions, month, today),
    [budgets.data, money.transactions, month, today],
  );
  const suggestion = useMemo(() => {
    const closed = history.data ?? [];
    const mine = categoriesOf(money.categories, PERSONAL_BOOK_ID, 'expense').map((c) => c.id);
    const top = topByAverage(closed, money.transactions, mine, current, today);
    return suggestBudget(closed, money.transactions, top, current, today);
  }, [history.data, money.categories, money.transactions, current, today]);
  /** The last month before this one that had a budget: limits are kept per month. */
  const before = useMemo(() => {
    const mine = categoriesOf(money.categories, PERSONAL_BOOK_ID, 'expense');
    return (budgets.data ?? [])
      .filter((b) => b.month < month)
      .map((b) => ({ ...b, categories: b.categories.filter((c) => mine.some((m) => m.id === c.categoryId)) }))
      .filter((b) => b.categories.length > 0)
      .sort((a, b) => b.month.localeCompare(a.month))[0];
  }, [budgets.data, money.categories, month]);

  if (money.loading || budgets.isPending) {
    return (
      <Screen top="tab" bottom="tabs" scroll={false}>
        <Skeleton width={120} height={26} />
        <Skeleton width={200} height={56} />
        <Skeleton width="100%" height={10} radius={5} />
        <Skeleton width="100%" height={320} radius={20} />
      </Screen>
    );
  }

  const catName = (id: string) => money.categories.find((c) => c.id === id)?.short ?? id;
  const header = (
    <View style={styles.header}>
      <Text variant="title" accessibilityRole="header">
        Budget
      </Text>
      <MonthSwitch month={month} current={current} onChange={setMonth} />
    </View>
  );
  const refresh = {
    refreshing: money.refreshing || budgets.isRefetching,
    onRefresh: () => void Promise.all([money.refetch(), budgets.refetch(), recurring.refetch()]),
  };

  if (budgets.isLoadingError) {
    return (
      <Screen top="tab" bottom="tabs" gap={space[18]}>
        {header}
        <LoadError what="your budgets" onRetry={() => void budgets.refetch()} />
      </Screen>
    );
  }

  if (!status) {
    const setLimits = (cats: Parameters<typeof replace.mutate>[0], total: number) =>
      replace.mutate(cats, {
        onSuccess: () => show({ message: `Budget set · ${inr(total)} a month` }),
      });
    const beforeTotal = before?.categories.reduce((s, c) => s + c.limit, 0) ?? 0;
    const past = month < current;
    return (
      <Screen top="tab" bottom="tabs" gap={space[18]} refresh={refresh}>
        {header}
        <EmptyState
          icon="pie"
          title={past || before ? `No budget for ${monthName(month, true)}` : 'Set your first budget'}
          body={
            past
              ? 'There was no limit that month, so there’s nothing to compare.'
              : 'A monthly limit lets DHAN warn you before you overspend, not after.'
          }
        />
        {replace.error ? (
          <Banner icon="alert" tone="error">
            {replace.error.message}
          </Banner>
        ) : null}
        {before && !past ? (
          <Card>
            <Text variant="small" weight="semibold">
              {`Your ${monthName(before.month, true)} budget`}
            </Text>
            <Money amount={beforeTotal} size="sm" />
            <Text variant="small" color="muted">
              {listNames(before.categories.map((c) => `${catName(c.categoryId)} ${inr(c.limit)}`))}
            </Text>
            <Button
              label={`Same as ${monthName(before.month, true)}`}
              size="sm"
              loading={replace.isPending}
              onPress={() => setLimits(before.categories, beforeTotal)}
            />
          </Card>
        ) : null}
        {past ? null : (
          <Card>
            <View style={styles.sugHead}>
              <Icon name="sparkle" size={iconSize.lg} color="primary" />
              <Text variant="small" weight="semibold">
                Suggested for you
              </Text>
            </View>
            {suggestion.total > 0 ? (
              <>
                <Money amount={suggestion.total} size="sm" />
                <Text variant="small" color="muted">
                  {`Based on what you usually spend, with 10% breathing room. Split across ${listNames(
                    Object.entries(suggestion.split)
                      .sort((a, b) => b[1] - a[1])
                      .map(([id]) => catName(id)),
                  )}.`}
                </Text>
              </>
            ) : (
              <Text variant="small" color="muted">
                Add a few expenses and DHAN will suggest a limit from your spending. Or set one yourself now.
              </Text>
            )}
            <View style={styles.row10}>
              {suggestion.total > 0 && (
                <Button
                  label={`Use ${inr(suggestion.total)}`}
                  size="sm"
                  grow
                  kind={before ? 'secondary' : 'primary'}
                  loading={replace.isPending}
                  onPress={() =>
                    setLimits(
                      Object.entries(suggestion.split).map(([categoryId, limit]) => ({
                        categoryId,
                        limit,
                        rollover: false,
                        warnAtPercent: 90,
                      })),
                      suggestion.total,
                    )
                  }
                />
              )}
              <Button
                label={suggestion.total > 0 ? 'Set my own' : 'Set a budget'}
                kind={suggestion.total > 0 ? 'secondary' : 'primary'}
                size="sm"
                grow
                onPress={() => router.push({ pathname: '/budget/new/edit', params: { month } })}
              />
            </View>
          </Card>
        )}
      </Screen>
    );
  }

  const isCurrent = month === current;
  const warn = isCurrent
    ? (status.categories.find((c) => c.tone === 'over') ?? status.categories.find((c) => c.tone === 'warn'))
    : undefined;
  const carried = status.categories.reduce((s, c) => s + c.carried, 0);
  const catIcon = (id: string) => money.categories.find((c) => c.id === id)?.icon ?? 'tag';
  const rest =
    status.daysLeft === 1 ? 'the rest of the month' : `the next ${plural(status.daysLeft, 'day', 'days')}`;
  const dueFor = (id: string) =>
    (recurring.data ?? [])
      .filter((r) => r.categoryId === id && r.kind !== 'subscription' && r.kind !== 'income')
      .sort((a, b) => a.nextDate.localeCompare(b.nextDate))[0];
  const noteFor = (s: CategoryBudgetStatus) => {
    if (s.tone === 'over') return `${inrExact(-s.left)} over`;
    if (!isCurrent) return `${inr(s.left)} left`;
    if (s.tone === 'warn') return `${inr(s.left)} left · slow down a little`;
    const due = dueFor(s.categoryId);
    return due && monthOf(due.nextDate) <= shiftMonth(month, 1)
      ? `${inr(s.left)} left · ${due.name} due ${dayMonth(due.nextDate)}`
      : `${inr(s.left)} left`;
  };

  return (
    <Screen top="tab" bottom="tabs" refresh={refresh}>
      {header}
      {book === PERSONAL_BOOK_ID ? null : (
        <Banner icon="info" tone="neutral">
          Budgets cover your Personal book. Business spending isn’t counted here.
        </Banner>
      )}
      <View style={styles.gap12}>
        <View style={styles.leftRow}>
          <Money amount={Math.abs(status.left)} size="hero" color={status.left < 0 ? 'expense' : 'ink'} />
          <Text variant="body" color="muted">
            {status.left < 0 ? 'over budget' : month < current ? 'left at the end' : 'left to spend'}
          </Text>
        </View>
        <ProgressBar
          value={status.pct}
          height={10}
          tone={status.left < 0 ? 'expense' : 'primary'}
          accessibilityLabel={`${status.pct} percent of budget used`}
        />
        <View style={styles.between}>
          <Text variant="meta" color="muted" tabular>{`${inr(status.spent)} spent`}</Text>
          <Text variant="meta" color="muted" tabular>{`${inr(status.limit)} budget`}</Text>
        </View>
        {carried > 0 ? (
          <Text variant="meta" color="muted">
            {`With ${inr(carried)} left over from ${monthName(shiftMonth(month, -1), true)}`}
          </Text>
        ) : null}
        {isCurrent && status.left > 0 ? (
          <Text variant="small">
            {`${plural(status.daysLeft, 'day', 'days')} to go · about `}
            <Text variant="small" weight="semibold">{`${inr(status.perDay)} a day`}</Text>
            {' keeps you on track'}
          </Text>
        ) : null}
      </View>
      {warn ? (
        <Banner icon="alert" tone="warn">
          {warn.tone === 'over'
            ? `${catName(warn.categoryId)} is over by ${inrExact(-warn.left)} this month.`
            : `${catName(warn.categoryId)} is at ${warn.pct}%. ${warn.left > 0 ? `Only ${inr(warn.left)}` : 'Nothing'} left for ${rest}.`}
        </Banner>
      ) : null}
      <ListCard>
        {status.categories.map((s) => (
          <CategoryRow
            key={s.categoryId}
            s={s}
            name={catName(s.categoryId)}
            icon={catIcon(s.categoryId)}
            note={noteFor(s)}
            onPress={() => router.push({ pathname: `/budget/${s.categoryId}`, params: { month } })}
          />
        ))}
      </ListCard>
      <Button
        label="+ Add category budget"
        kind="dashed"
        size="md"
        onPress={() => router.push({ pathname: '/budget/new/edit', params: { month } })}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  monthRow: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  gap12: { gap: space[12] },
  leftRow: { flexDirection: 'row', alignItems: 'baseline', gap: space[10], flexWrap: 'wrap' },
  between: { flexDirection: 'row', justifyContent: 'space-between' },
  catRow: { gap: space[10], paddingVertical: space[16] },
  catHead: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  grow: { flex: 1 },
  sugHead: { flexDirection: 'row', alignItems: 'center', gap: space[10] },
  row10: { flexDirection: 'row', gap: space[10] },
});

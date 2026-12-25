import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import {
  Banner,
  Button,
  Card,
  DailyBars,
  EmptyState,
  IconButton,
  ListCard,
  Money,
  ProgressBar,
  Screen,
  SectionHeader,
  Text,
  TopBar,
  TransactionRow,
} from '@/components';
import { useBudgets } from '@/data/queries';
import { useMoneyData, useScopedHistory, useToday } from '@/features/shared/hooks';
import { LoadError } from '@/features/shared/LoadError';
import { space } from '@/theme';
import { categoryHistory, monthBudget, projectedSpend } from '@/utils/budget';
import { daysInMonth, dayMonth, monthName, parts, shiftMonth, weekdayDayMonth } from '@/utils/dates';
import { describeTransaction } from '@/utils/describe';
import { inr, inrExact } from '@/utils/format';
import { inMonth, sortNewestFirst } from '@/utils/summary';

export function CategoryBudgetScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ category: string; month?: string }>();
  const category = params.category;
  const { today, month: current } = useToday();
  const month = params.month ?? current;
  const money = useMoneyData('personal');
  const budgets = useBudgets();
  const history = useScopedHistory('personal');
  const cat = money.categories.find((c) => c.id === category);

  const view = useMemo(() => {
    const status = monthBudget(budgets.data, money.transactions, month, today);
    const s = status?.categories.find((c) => c.categoryId === category);
    const txs = sortNewestFirst(
      inMonth(money.transactions, month).filter((t) => t.type === 'expense' && t.categoryId === category),
    );
    const days = Array.from({ length: daysInMonth(month) }, () => 0);
    for (const t of txs) {
      const d = parts(t.date).d - 1;
      days[d] = (days[d] ?? 0) + t.amount;
    }
    const hist = categoryHistory(history.data ?? [], money.transactions, category ?? '', month);
    const projected = s ? projectedSpend(s.spent, month, today) : 0;
    return { status, s, txs, days, hist, projected };
  }, [budgets.data, money.transactions, history.data, month, today, category]);

  if (!cat || !view.s) {
    return (
      <Screen>
        <TopBar title={cat?.short ?? 'Budget'} />
        {money.loading || budgets.isPending ? null : budgets.isLoadingError ? (
          <LoadError what="your budgets" onRetry={() => void budgets.refetch()} />
        ) : (
          <EmptyState
            icon="pie"
            title="No budget for this category"
            body="Set a monthly limit and DHAN will warn you before you go over."
          >
            {cat && !cat.removed ? (
              <Button
                label="Set a budget"
                size="sm"
                onPress={() => router.push({ pathname: `/budget/${cat.id}/edit`, params: { month } })}
              />
            ) : null}
          </EmptyState>
        )}
      </Screen>
    );
  }

  const { s, status, projected } = view;
  const over = projected - s.limit;
  const tone = s.tone === 'over' ? 'expense' : s.tone === 'warn' ? 'warn' : 'primary';
  const last = `${daysInMonth(month)} ${monthName(month)}`;
  const isCurrent = month === current;
  const when = isCurrent ? 'this month' : `in ${monthName(month, true)}`;

  return (
    <Screen gap={space[20]}>
      <TopBar
        title={cat.short}
        trailing={
          <IconButton
            icon="edit"
            accessibilityLabel="Edit budget"
            onPress={() => router.push({ pathname: `/budget/${cat.id}/edit`, params: { month } })}
          />
        }
      />
      <View style={styles.gap12}>
        <View style={styles.leftRow}>
          <Money amount={Math.abs(s.left)} size="hero" color={s.left < 0 ? 'expense' : 'ink'} />
          <Text variant="body" color="muted">
            {s.left < 0 ? `over ${inr(s.limit)}` : `left of ${inr(s.limit)}`}
          </Text>
        </View>
        <ProgressBar value={s.pct} tone={tone} height={10} accessibilityLabel={`${s.pct} percent used`} />
        <View style={styles.between}>
          <Text variant="meta" color="muted" tabular>{`${inr(s.spent)} spent`}</Text>
          <Text variant="meta" color="muted" tabular>{`${s.pct}%`}</Text>
        </View>
        {s.carried > 0 ? (
          <Text variant="meta" color="muted">
            {`With ${inr(s.carried)} left over from ${monthName(shiftMonth(month, -1), true)}`}
          </Text>
        ) : null}
      </View>
      {s.tone === 'over' ? (
        <Banner icon="alert" tone="warn">
          {`${isCurrent ? 'You’re' : 'You went'} ${inrExact(-s.left)} over your ${cat.short} budget ${when}.`}
        </Banner>
      ) : isCurrent && over > 0 ? (
        <Banner icon="alert" tone="warn">
          {`At this pace you’ll go about ${inr(Math.max(50, Math.round(over / 50) * 50))} over by ${last}.`}
        </Banner>
      ) : isCurrent && s.tone === 'warn' ? (
        <Banner icon="alert" tone="warn">
          {`${cat.short} is at ${s.pct}%. ${inr(s.left)} left for ${status && status.daysLeft > 1 ? `the next ${status.daysLeft} days` : 'the rest of the month'}.`}
        </Banner>
      ) : null}
      <Card>
        <View style={styles.between}>
          <Text variant="section">Daily spending</Text>
          <Text variant="meta" color="muted">
            {monthName(month)}
          </Text>
        </View>
        <DailyBars
          values={view.days}
          highlight={isCurrent ? parts(today).d - 1 : -1}
          labels={[`1 ${monthName(month)}`, `15 ${monthName(month)}`, last]}
        />
      </Card>
      <Card gap={space[8]}>
        <View style={styles.hist}>
          {view.hist.map((h) => (
            <View
              key={h.month}
              style={styles.histCol}
              accessible
              accessibilityLabel={`${monthName(h.month, true)} ${inr(h.spent)}`}
            >
              <Text variant="caption" color="muted">
                {monthName(h.month, true)}
              </Text>
              <Text variant="body" weight="semibold" tabular color={h.spent > s.limit ? 'expense' : 'ink'}>
                {inr(h.spent)}
              </Text>
            </View>
          ))}
        </View>
      </Card>
      <SectionHeader title="Where it went" />
      {view.txs.length ? (
        <ListCard>
          {view.txs.map((t) => {
            const v = describeTransaction(t, money.categories, money.accounts, { today });
            const acct = money.accounts.find((a) => a.id === t.accountId)?.name;
            return (
              <TransactionRow
                key={t.id}
                view={{ ...v, subtitle: [weekdayDayMonth(t.date), acct].filter(Boolean).join(' · ') }}
                onPress={() => router.push(`/transactions/${t.id}`)}
              />
            );
          })}
        </ListCard>
      ) : (
        <Text
          variant="small"
          color="muted"
        >{`No ${cat.short.toLowerCase()} spending ${isCurrent ? `since ${dayMonth(`${month}-01`)}` : when}.`}</Text>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap12: { gap: space[12] },
  leftRow: { flexDirection: 'row', alignItems: 'baseline', gap: space[10], flexWrap: 'wrap' },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  hist: { flexDirection: 'row', gap: space[8] },
  histCol: { flex: 1, gap: space[4] },
});

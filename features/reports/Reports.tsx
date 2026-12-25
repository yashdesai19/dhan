import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import {
  Banner,
  Button,
  Card,
  CategoryBars,
  GroupedBarChart,
  Icon,
  IconTile,
  KpiTile,
  ListCard,
  ListRow,
  RowAmount,
  Screen,
  SectionHeader,
  SegmentedControl,
  Skeleton,
  Text,
  TopBar,
} from '@/components';
import { useAssets, useLiabilities } from '@/data/queries';
import { useActiveBook, useMoneyData, useScopedHistory, useToday } from '@/features/shared/hooks';
import { iconSize, radius, size, space, useColors } from '@/theme';
import { bookHistory, profitAndLoss } from '@/utils/books';
import { categoryOptions } from '@/utils/categories';
import { dayMonth, monthName, shiftMonth } from '@/utils/dates';
import { inr, signedPercent } from '@/utils/format';
import { netWorth } from '@/utils/netWorth';
import {
  compareWithPrevious,
  largestCategories,
  quarterSeries,
  reportSpan,
  sixMonthSeries,
  topExpenses,
  type Period,
} from '@/utils/reports';
import { monthTotals, spendingBreakdown } from '@/utils/summary';

function OfflineError({ onRetry }: { onRetry: () => void }) {
  const c = useColors();
  return (
    <View
      style={[styles.error, { backgroundColor: c.surface, borderColor: c.line }]}
      accessibilityRole="alert"
    >
      <View style={[styles.errorIcon, { backgroundColor: c.expenseSoft }]}>
        <Icon name="alert" size={iconSize.xxl + 2} color="expense" />
      </View>
      <Text variant="profileName" align="center" style={styles.errorTitle}>
        Couldn’t load your reports
      </Text>
      <Text variant="small" color="muted" align="center">
        This needs a connection. Your transactions are safe on this phone.
      </Text>
      <View style={styles.retry}>
        <Button label="Try again" kind="secondary" size="sm" icon="repeat" onPress={onRetry} />
      </View>
    </View>
  );
}

export function ReportsScreen() {
  const router = useRouter();
  const { month } = useToday();
  const money = useMoneyData();
  const history = useScopedHistory();
  const { book, books, isBusiness } = useActiveBook();
  const assets = useAssets();
  const liabilities = useLiabilities();
  const [period, setPeriod] = useState<Period>('month');

  const view = useMemo(() => {
    const h = history.data ?? [];
    const t = money.transactions;
    const span = reportSpan(period, month);
    // The loaded history is five months; two years covers the financial year before this one
    const past = period === 'month' ? h : bookHistory(t, month, 24);
    const totals = monthTotals(t, span.months);
    const breakdown = spendingBreakdown(t, span.months, money.categories);
    const largest = categoryOptions(largestCategories(past, t, span, money.categories), books);
    const compare = compareWithPrevious(past, t, span, [
      { id: 'total', label: 'Total spending' },
      ...largest.map((c) => ({ id: c.value, label: c.label })),
    ]);
    const nw = netWorth(money.accounts, assets.data ?? [], liabilities.data ?? []);
    const lastNw = h.at(-1)?.netWorth ?? nw.net;
    return {
      span,
      totals,
      breakdown,
      compare,
      series: period === 'month' ? sixMonthSeries(h, t, month) : quarterSeries(t, month, period),
      top: topExpenses(t, span.months),
      nw,
      nwChange: nw.net - lastNw,
      pl: profitAndLoss(t, span.months, money.categories),
    };
  }, [history.data, money, month, period, books, assets.data, liabilities.data]);

  const offline = history.isError;
  const loading = money.loading || history.isPending;
  const prev = view.span.previousLabel;

  return (
    <Screen
      gap={space[18]}
      refresh={{ refreshing: history.isRefetching, onRefresh: () => void history.refetch() }}
    >
      <TopBar title={isBusiness ? (book?.name ?? 'Reports') : 'Reports'} />
      {offline ? (
        <Banner icon="wifioff" tone="neutral">
          You’re offline. Anything you add will sync when you’re back.
        </Banner>
      ) : null}
      {!offline ? (
        <SegmentedControl
          accessibilityLabel="Report period"
          value={period}
          onChange={setPeriod}
          options={[
            { value: 'month', label: 'Month' },
            { value: 'quarter', label: 'Quarter' },
            { value: 'year', label: 'Year' },
          ]}
        />
      ) : null}
      {!offline ? (
        <View style={styles.between}>
          <Text variant="body" weight="semibold">
            {view.span.title}
          </Text>
          <Text variant="meta" color="muted">{`vs ${prev}`}</Text>
        </View>
      ) : null}
      <View style={styles.grid}>
        <View style={styles.gridRow}>
          <KpiTile label={isBusiness ? 'Sales' : 'Earned'} value={inr(view.totals.income)} />
          <KpiTile label={isBusiness ? 'Expenses' : 'Spent'} value={inr(view.totals.spent)} />
        </View>
        {!offline ? (
          <View style={styles.gridRow}>
            <KpiTile
              label={isBusiness ? 'Profit' : 'Saved'}
              value={inr(view.totals.net)}
              tone={view.totals.net >= 0 ? 'income' : undefined}
            />
            <KpiTile
              label={isBusiness ? 'Margin' : 'Savings rate'}
              value={`${view.totals.savingsRate}%`}
              tone={view.totals.net >= 0 ? 'income' : undefined}
            />
          </View>
        ) : null}
      </View>
      {offline ? (
        <>
          <Text variant="caption" color="muted">
            Last updated 10:42 am
          </Text>
          <OfflineError onRetry={() => void history.refetch()} />
        </>
      ) : loading ? (
        <Skeleton width="100%" height={220} radius={radius.card} />
      ) : (
        <>
          {isBusiness ? (
            <>
              <SectionHeader title={`Profit and loss · ${view.span.label}`} />
              <ListCard>
                {view.pl.income.map((l) => (
                  <ListRow
                    key={l.id}
                    title={l.label}
                    pad={10}
                    trailing={<RowAmount value={inr(l.amount)} color="income" />}
                  />
                ))}
                {view.pl.expenses.map((l) => (
                  <ListRow
                    key={l.id}
                    title={l.label}
                    pad={10}
                    trailing={<RowAmount value={inr(l.amount)} />}
                  />
                ))}
                <ListRow
                  title={view.pl.profit >= 0 ? 'Net profit' : 'Net loss'}
                  subtitle={`${inr(view.pl.totalIncome)} in · ${inr(view.pl.totalExpenses)} out`}
                  pad={14}
                  trailing={
                    <RowAmount
                      value={inr(view.pl.profit)}
                      color={view.pl.profit >= 0 ? 'income' : 'expense'}
                    />
                  }
                />
              </ListCard>
            </>
          ) : null}
          <Card>
            <View style={styles.between}>
              <Text variant="section">Income vs spending</Text>
              <Text variant="meta" color="muted">
                {period === 'month' ? '6 months' : period === 'quarter' ? '4 quarters' : 'By quarter'}
              </Text>
            </View>
            <GroupedBarChart data={view.series} />
          </Card>
          <Card>
            <Text variant="section">Spending by category</Text>
            <CategoryBars rows={view.breakdown.slices} />
          </Card>
          <SectionHeader title={`Compared with ${prev}`} />
          <ListCard>
            {view.compare.map((r) => {
              // Nothing last month has no percentage, so say how much it is instead
              const started = r.previous === 0 && r.current > 0;
              return (
                <ListRow
                  key={r.id}
                  title={r.label}
                  subtitle={`${inr(r.previous)} in ${prev}`}
                  trailing={
                    <RowAmount
                      value={started ? inr(r.current, 'plus') : signedPercent(r.change)}
                      color={started || r.change > 0 ? 'expense' : 'income'}
                    />
                  }
                  accessibilityLabel={
                    started
                      ? `${r.label}, ${inr(r.current)}, nothing in ${prev}`
                      : `${r.label}, ${r.change <= 0 ? 'down' : 'up'} ${Math.abs(r.change)} percent from ${inr(r.previous)}`
                  }
                />
              );
            })}
          </ListCard>
          <SectionHeader title="Top expenses" />
          <ListCard>
            {view.top.map((t) => {
              const cat = money.categories.find((x) => x.id === t.categoryId);
              return (
                <ListRow
                  key={t.id}
                  leading={<IconTile icon={cat?.icon ?? 'receipt'} />}
                  title={t.title}
                  subtitle={`${cat?.short ?? ''} · ${dayMonth(t.date)}`}
                  trailing={<RowAmount value={inr(t.amount)} />}
                  onPress={() => router.push(`/transactions/${t.id}`)}
                />
              );
            })}
          </ListCard>
          <Text variant="meta" color="muted">
            Your share of group expenses, like rent and trips, counts as spending once you settle up.
          </Text>
          {history.hasNetWorth ? (
            <ListCard>
              <ListRow
                leading={<IconTile icon="trend" tone="primary" size="lg" />}
                title={`Net worth ${inr(view.nw.net)}`}
                subtitle={`${inr(view.nwChange, 'plus')} since ${monthName(shiftMonth(month, -1), true)}`}
                subtitleColor={view.nwChange >= 0 ? 'income' : 'expense'}
                chevron
                pad={14}
                onPress={() => router.push('/reports/net-worth')}
              />
            </ListCard>
          ) : null}
          <Button
            label="Export PDF or Excel"
            kind="secondary"
            icon="download"
            onPress={() => router.push('/export')}
          />
          <SectionHeader
            title="Account balances"
            action="Accounts"
            onAction={() => router.push('/accounts')}
          />
          <ListCard>
            {money.accounts
              .filter((a) => !a.archived && a.type !== 'cash' && a.type !== 'wallet')
              .map((a) => (
                <ListRow
                  key={a.id}
                  leading={<IconTile icon={a.type === 'credit' ? 'card' : 'bank'} size="sm" />}
                  title={a.name}
                  pad={10}
                  trailing={<RowAmount value={inr(a.balance)} color={a.balance < 0 ? 'expense' : 'ink'} />}
                />
              ))}
            <ListRow
              leading={<IconTile icon="cash" size="sm" />}
              title="Cash and wallets"
              pad={10}
              trailing={
                <RowAmount
                  value={inr(
                    money.accounts
                      .filter((a) => !a.archived && (a.type === 'cash' || a.type === 'wallet'))
                      .reduce((s, a) => s + a.balance, 0),
                  )}
                />
              }
            />
          </ListCard>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  grid: { gap: space[10] },
  gridRow: { flexDirection: 'row', gap: space[10] },
  error: {
    alignItems: 'center',
    gap: space[10],
    paddingVertical: space[28],
    paddingHorizontal: space[16],
    borderWidth: 1,
    borderRadius: radius.card,
  },
  errorIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  errorTitle: { paddingTop: space[4] },
  retry: { alignSelf: 'stretch', paddingTop: space[8], minHeight: size.buttonSm },
});

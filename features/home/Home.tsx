import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import {
  Avatar,
  Banner,
  Card,
  Divider,
  Icon,
  IconButton,
  Money,
  Pill,
  ProgressBar,
  Screen,
  SectionHeader,
  SegmentedBar,
  Skeleton,
  Text,
  Touchable,
  TransactionRow,
  type IconName,
} from '@/components';
import { useBudgets, useGroupExpenses, usePeople, useSettlements, useUser } from '@/data/queries';
import { useBookClients } from '@/features/clients/useBookClients';
import { BookSwitcher } from '@/features/shared/BookSwitcher';
import { useActiveBook, useMoneyData, useToday } from '@/features/shared/hooks';
import { LoadError } from '@/features/shared/LoadError';
import { useNotifications } from '@/features/shared/useNotifications';
import { usePrefsStore } from '@/store/prefs';
import { useHighlightStore } from '@/store/ui';
import { iconSize, radius, size, space, useColors, type ColorName } from '@/theme';
import { PERSONAL_BOOK_ID } from '@/utils/books';
import { monthBudget } from '@/utils/budget';
import { clientRows, owedByClients } from '@/utils/clients';
import { dayMonth, fullDate, monthName } from '@/utils/dates';
import { describeTransaction } from '@/utils/describe';
import { inr, plural } from '@/utils/format';
import { FEATURES } from '@/utils/features';
import { overallPosition } from '@/utils/splits';
import { monthTotals, netBalance, sortNewestFirst, spendingBreakdown } from '@/utils/summary';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning,';
  if (h < 17) return 'Good afternoon,';
  return 'Good evening,';
}

const QUICK: { label: string; icon: IconName; color: ColorName; href: string }[] = [
  { label: 'Expense', icon: 'up', color: 'expense', href: '/add/expense' },
  { label: 'Income', icon: 'down', color: 'income', href: '/add/income' },
  { label: 'Transfer', icon: 'transfer', color: 'ink', href: '/add/transfer' },
  { label: 'Split', icon: 'users', color: 'ink', href: '/add/split' },
];

export function HomeLoading() {
  return (
    <Screen top="home" bottom="tabs" scroll={false} testID="home-loading">
      <View
        style={styles.header}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel="Loading your dashboard"
      >
        <Skeleton width={44} height={44} radius={22} />
        <View style={styles.headerText}>
          <Skeleton width={90} height={10} />
          <Skeleton width={60} height={14} />
        </View>
        <Skeleton width={44} height={44} radius={22} />
        <Skeleton width={44} height={44} radius={22} />
      </View>
      <View style={styles.gap12}>
        <Skeleton width={150} height={12} />
        <Skeleton width={230} height={50} radius={12} />
        <Skeleton width={130} height={22} radius={11} />
      </View>
      <Skeleton width="100%" height={76} radius={radius.card} />
      <View style={styles.quick}>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={styles.quickItem}>
            <Skeleton width={56} height={56} radius={radius.quick} />
            <Skeleton width={44} height={10} />
          </View>
        ))}
      </View>
      <Skeleton width="100%" height={190} radius={radius.card} />
      <View style={styles.gap12}>
        <Skeleton width={80} height={14} />
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={styles.skelRow}>
            <Skeleton width={42} height={42} radius={radius.tile} />
            <View style={styles.headerText}>
              <Skeleton width="55%" height={12} />
              <Skeleton width="35%" height={10} />
            </View>
            <Skeleton width={56} height={12} />
          </View>
        ))}
      </View>
    </Screen>
  );
}

/** An amount somebody owes, and who. */
function OweTile({
  label,
  value,
  color,
  sub,
  onPress,
}: {
  label: string;
  value: number;
  color: ColorName;
  sub: string;
  onPress: () => void;
}) {
  const c = useColors();
  return (
    <Touchable
      onPress={onPress}
      accessibilityLabel={`${label} ${inr(value)} ${sub}`}
      style={[styles.tile, { backgroundColor: c.surface, borderColor: c.line }]}
    >
      <Text variant="meta" color="muted">
        {label}
      </Text>
      <Text variant="heading" tabular color={color}>
        {inr(value)}
      </Text>
      <Text variant="caption" color="muted" numberOfLines={1}>
        {sub}
      </Text>
    </Touchable>
  );
}

export function HomeScreen() {
  const c = useColors();
  const router = useRouter();
  const { today, month } = useToday();
  const money = useMoneyData();
  const { id: bookId, isBusiness } = useActiveBook();
  const budgets = useBudgets();
  const groupExpenses = useGroupExpenses();
  const settlements = useSettlements();
  const people = usePeople();
  const { here: clients, query: clientsQuery } = useBookClients();
  const { unread } = useNotifications();
  const user = useUser();
  const hideBalances = usePrefsStore((s) => s.hideBalances);
  const [revealed, setRevealed] = useState(false);
  // Switching the setting off and on again hides the balance again
  if (revealed && !hideBalances) setRevealed(false);
  const highlightId = useHighlightStore((s) => s.id);
  const setHighlight = useHighlightStore((s) => s.set);

  useEffect(() => {
    if (!highlightId) return;
    const t = setTimeout(() => setHighlight(null), 5000);
    return () => clearTimeout(t);
  }, [highlightId, setHighlight]);

  const view = useMemo(() => {
    const { accounts, transactions, categories } = money;
    const balance = netBalance(accounts);
    const totals = monthTotals(transactions, month);
    const breakdown = spendingBreakdown(transactions, month, categories);
    const budget = monthBudget(budgets.data, transactions, month, today);
    const pos = overallPosition(groupExpenses.data ?? [], settlements.data ?? [], 'me');
    const name = (id: string) => people.data?.find((p) => p.id === id)?.name ?? 'Former member';
    const owe = Object.entries(pos.byPerson)
      .filter(([, v]) => v < 0)
      .map(([id]) => name(id));
    const owed = Object.entries(pos.byPerson)
      .filter(([, v]) => v > 0)
      .map(([id]) => name(id));
    const recent = sortNewestFirst(transactions).slice(0, 5);
    return { balance, totals, breakdown, budget, pos, owe, owed, recent };
  }, [money, budgets.data, groupExpenses.data, settlements.data, people.data, month, today]);

  if (money.loading || budgets.isPending) return <HomeLoading />;
  if (money.error) {
    return (
      <Screen top="home" bottom="tabs">
        <LoadError what="your dashboard" onRetry={() => void money.refetch()} />
      </Screen>
    );
  }

  const firstName = user.data?.name.split(' ')[0] ?? '';
  const { balance, totals, breakdown, budget, pos, owe, owed, recent } = view;
  const joinNames = (xs: string[]) =>
    xs.length <= 2 ? xs.join(', ') : `${xs.slice(0, 2).join(', ')} +${xs.length - 2}`;
  const owing = clientRows(clients)
    .filter((r) => r.status.pending > 0)
    .map((r) => r.client.name);
  // Not while the list is missing: "nothing pending" could be wrong
  const showClients = !!clientsQuery.data && (isBusiness || clients.length > 0);

  return (
    <Screen
      top="home"
      bottom="tabs"
      refresh={{
        refreshing: money.refreshing,
        onRefresh: () =>
          void Promise.all([
            money.refetch(),
            budgets.refetch(),
            groupExpenses.refetch(),
            settlements.refetch(),
            people.refetch(),
            clientsQuery.refetch(),
          ]),
      }}
    >
      <View style={styles.header}>
        <Avatar initials={user.data?.initials ?? ''} soft size="xxl" />
        <View style={styles.headerText}>
          <Text variant="meta" color="muted">
            {greeting()}
          </Text>
          <Text variant="greeting">{firstName}</Text>
        </View>
        {FEATURES.DHAN_AI && (
          <IconButton
            icon="sparkle"
            accessibilityLabel="Ask DHAN AI"
            onPress={() => router.push('/assistant')}
          />
        )}
        <IconButton
          icon="bell"
          accessibilityLabel={unread ? 'Notifications, unread' : 'Notifications'}
          badge={unread > 0}
          onPress={() => router.push('/notifications')}
        />
      </View>

      <BookSwitcher />

      <View style={styles.gap6}>
        <Text variant="small" color="muted">
          {`Total balance · ${plural(balance.count, 'account', 'accounts')}`}
        </Text>
        {revealed || !hideBalances ? (
          <Money
            amount={balance.total}
            size="hero"
            accessibilityLabel={`Total balance ${balance.total} rupees`}
          />
        ) : (
          <Touchable accessibilityLabel="Show balance" onPress={() => setRevealed(true)} feedback="none">
            <Text variant="displayXl" color="faint">
              ₹ ••••••
            </Text>
          </Touchable>
        )}
        <View style={styles.pillRow}>
          <Pill
            label={`${inr(totals.net, 'plus')} this month`}
            tone={totals.net >= 0 ? 'income' : 'expense'}
          />
          <Text variant="meta" color="muted">
            {`vs 1 ${monthName(month)}`}
          </Text>
        </View>
      </View>

      <View style={[styles.kpis, { backgroundColor: c.surface, borderColor: c.line }]}>
        {[
          { label: isBusiness ? 'Sales' : 'Income', value: inr(totals.income), color: 'ink' as ColorName },
          { label: isBusiness ? 'Expenses' : 'Spent', value: inr(totals.spent), color: 'ink' as ColorName },
          {
            label: isBusiness ? 'Profit' : 'Net flow',
            value: inr(totals.net, 'plus'),
            color: (totals.net >= 0 ? 'income' : 'expense') as ColorName,
          },
        ].map((k, i) => (
          <View
            key={k.label}
            style={[styles.kpi, i > 0 ? { borderLeftWidth: 1, borderLeftColor: c.line } : null]}
            accessible
            accessibilityLabel={`${k.label} ${k.value}`}
          >
            <Text variant="caption" color="muted">
              {k.label}
            </Text>
            <Text variant="greeting" tabular color={k.color} numberOfLines={1} maxScale={1.3}>
              {k.value}
            </Text>
          </View>
        ))}
      </View>

      <View style={styles.quick}>
        {QUICK.map((q) => (
          <Touchable
            key={q.label}
            accessibilityLabel={`Add ${q.label.toLowerCase()}`}
            onPress={() => router.push(q.href)}
            style={styles.quickItem}
          >
            <View style={[styles.quickTile, { backgroundColor: c.surface, borderColor: c.line }]}>
              <Icon name={q.icon} size={iconSize.xxl} color={q.color} />
            </View>
            <Text variant="caption" weight="medium">
              {q.label}
            </Text>
          </Touchable>
        ))}
      </View>

      {totals.income > 0 || totals.spent > 0 ? (
        <Banner icon="sparkle">
          {totals.income === 0
            ? `You’ve spent ${inr(totals.spent)} so far this month.`
            : totals.spent > totals.income
              ? `You’ve spent ${inr(totals.spent - totals.income)} more than you earned this month.`
              : `You’ve kept ${inr(totals.income - totals.spent)} of ${inr(totals.income)} earned this month.`}
        </Banner>
      ) : null}

      <Card>
        <View style={styles.between}>
          <Text variant="section">Where it went</Text>
          <Text variant="meta" color="muted">
            {monthName(month, true)}
          </Text>
        </View>
        {breakdown.total > 0 ? (
          <SegmentedBar slices={breakdown.slices} />
        ) : (
          <Text variant="small" color="muted">
            No spending yet this month.
          </Text>
        )}
        {budget && bookId === PERSONAL_BOOK_ID ? (
          <>
            <Divider />
            <Touchable
              onPress={() => router.navigate('/budget')}
              accessibilityLabel={`Monthly budget, ${inr(budget.spent)} of ${inr(budget.limit)}, ${inr(Math.abs(budget.left))} ${budget.left < 0 ? 'over' : 'left'}`}
              style={styles.gap8}
            >
              <View style={styles.between}>
                <Text variant="small">Monthly budget</Text>
                <Text variant="small" tabular>
                  <Text variant="small" weight="semibold">
                    {inr(budget.spent)}
                  </Text>
                  <Text variant="small" color="muted">{` / ${inr(budget.limit)}`}</Text>
                </Text>
              </View>
              <ProgressBar value={budget.pct} height={8} tone={budget.left < 0 ? 'expense' : 'primary'} />
              <Text variant="meta" color="muted">
                {`${inr(Math.abs(budget.left))} ${budget.left < 0 ? 'over' : 'left'} · ${plural(budget.daysLeft, 'day', 'days')} to go`}
              </Text>
            </Touchable>
          </>
        ) : null}
      </Card>

      {isBusiness ? null : (
        <View style={styles.tiles}>
          <OweTile
            label="You owe"
            value={pos.owe}
            color="expense"
            sub={owe.length ? `to ${joinNames(owe)}` : 'All square'}
            onPress={() => router.push('/splits')}
          />
          <OweTile
            label="You’re owed"
            value={pos.owed}
            color="income"
            sub={owed.length ? `from ${joinNames(owed)}` : 'Nothing pending'}
            onPress={() => router.push('/splits')}
          />
        </View>
      )}
      {showClients ? (
        <View style={styles.tiles}>
          <OweTile
            label="Clients owe you"
            value={owedByClients(clients)}
            color="income"
            sub={
              owing.length
                ? `from ${joinNames(owing)}`
                : clients.length
                  ? 'Nothing pending'
                  : 'Add who you work for'
            }
            onPress={() => router.push('/clients')}
          />
        </View>
      ) : null}

      <View style={styles.gap4}>
        <SectionHeader title="Recent" action="See all" onAction={() => router.navigate('/activity')} />
        {recent.length === 0 ? (
          <Text variant="small" color="muted" style={styles.emptyRecent}>
            Nothing yet. Tap + to add your first expense.
          </Text>
        ) : (
          recent.map((t) => {
            const v = describeTransaction(t, money.categories, money.allAccounts, { today });
            const day = t.date.slice(0, 4) === today.slice(0, 4) ? dayMonth(t.date) : fullDate(t.date);
            const sub =
              t.date !== today && t.type !== 'split' ? { ...v, subtitle: `${v.subtitle} · ${day}` } : v;
            return (
              <TransactionRow
                key={t.id}
                view={sub}
                highlight={t.id === highlightId}
                onPress={() => router.push(`/transactions/${t.id}`)}
              />
            );
          })
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  headerText: { flex: 1, gap: 2 },
  gap4: { gap: space[4] },
  gap6: { gap: space[6] },
  gap8: { gap: space[8] },
  gap12: { gap: space[12] },
  pillRow: { flexDirection: 'row', alignItems: 'center', gap: space[8], marginTop: space[4] },
  kpis: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: radius.card,
    paddingVertical: space[16],
    paddingHorizontal: space[4],
  },
  kpi: { flex: 1, gap: space[4], paddingHorizontal: space[12] },
  quick: { flexDirection: 'row', justifyContent: 'space-between', gap: space[8] },
  quickItem: { flex: 1, alignItems: 'center', gap: space[8] },
  quickTile: {
    width: size.quickAction,
    height: size.quickAction,
    borderRadius: radius.quick,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  tiles: { flexDirection: 'row', gap: space[12] },
  tile: { flex: 1, gap: space[6], borderWidth: 1, borderRadius: radius.kpi, padding: space[16] },
  skelRow: { flexDirection: 'row', alignItems: 'center', gap: space[12], paddingVertical: space[10] },
  emptyRecent: { paddingVertical: space[12] },
});

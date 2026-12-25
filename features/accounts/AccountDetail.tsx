import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';

import {
  Banner,
  Button,
  EmptyState,
  IconButton,
  KpiTile,
  ListCard,
  Money,
  Screen,
  SectionHeader,
  Text,
  TopBar,
  TransactionRow,
} from '@/components';
import { useArchiveAccount, useRestoreAccount } from '@/data/queries';
import { undo } from '@/data/queries/actions';
import { useActiveBook, useMoneyData, useSwitchBook, useToday } from '@/features/shared/hooks';
import { LoadError } from '@/features/shared/LoadError';
import { runUndo } from '@/features/shared/undo';
import { useFiltersStore } from '@/store/filters';
import { useToastStore } from '@/store/ui';
import { space } from '@/theme';
import { ALL_BOOKS_ID } from '@/utils/books';
import { bookOf } from '@/utils/categories';
import { dayLabel } from '@/utils/dates';
import { describeTransaction } from '@/utils/describe';
import { inr } from '@/utils/format';
import { accountActivity, sortNewestFirst } from '@/utils/summary';
import { accountSubtitle } from './describe';

export function AccountDetailScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { today, month } = useToday();
  const money = useMoneyData('all');
  const { id: shownBook } = useActiveBook();
  const switchBook = useSwitchBook();
  const archive = useArchiveAccount();
  const restore = useRestoreAccount();
  const show = useToastStore((s) => s.show);
  const [error, setError] = useState<string | null>(null);
  const account = money.accounts.find((a) => a.id === id);

  const view = useMemo(() => {
    const kpis = accountActivity(money.transactions, id ?? '', month);
    const recent = sortNewestFirst(
      money.transactions.filter((t) => t.accountId === id || t.toAccountId === id),
    ).slice(0, 5);
    return { kpis, recent };
  }, [money.transactions, id, month]);

  if (!account) {
    return (
      <Screen>
        <TopBar title="Account" />
        {money.loading ? null : money.error ? (
          <LoadError what="this account" onRetry={() => void money.refetch()} />
        ) : (
          <EmptyState icon="bank" title="Account not found" body="It may have been removed." />
        )}
      </Screen>
    );
  }

  const failed = error ? (
    <Banner icon="alert" tone="error">
      {error}
    </Banner>
  ) : null;

  return (
    <Screen gap={space[20]}>
      <TopBar
        title={account.name}
        trailing={
          <IconButton
            icon="dots"
            accessibilityLabel="More options"
            onPress={() => router.push({ pathname: '/accounts/edit', params: { id: account.id } })}
          />
        }
      />
      <View style={styles.gap6}>
        <Text variant="small" color="muted">
          {accountSubtitle(account)}
        </Text>
        <Money amount={account.balance} exact size="hero" color={account.balance < 0 ? 'expense' : 'ink'} />
      </View>
      <View style={styles.kpis}>
        <KpiTile label="In" value={inr(view.kpis.in)} tone="income" />
        <KpiTile label="Out" value={inr(view.kpis.out)} />
        <KpiTile label="Moved" value={inr(view.kpis.moved)} />
      </View>
      {account.archived ? (
        <View style={styles.gap10}>
          <Banner icon="archive" tone="neutral">
            This account is archived: it’s out of your lists and totals, and its entries are kept.
          </Banner>
          <Button
            label="Bring back"
            kind="secondary"
            size="sm"
            loading={restore.isPending}
            onPress={() => {
              setError(null);
              restore.mutate(account.id, { onError: (e) => setError(e.message) });
            }}
          />
          {failed}
        </View>
      ) : (
        <View style={styles.gap10}>
          <View style={styles.actions}>
            <Button
              label="Transfer"
              kind="secondary"
              size="sm"
              icon="transfer"
              grow
              onPress={() => router.push({ pathname: '/add/transfer', params: { from: account.id } })}
            />
            <Button
              label="Edit"
              kind="secondary"
              size="sm"
              icon="edit"
              grow
              onPress={() => router.push({ pathname: '/accounts/edit', params: { id: account.id } })}
            />
            <Button
              label="Archive"
              kind="secondary"
              size="sm"
              icon="archive"
              grow
              loading={archive.isPending}
              onPress={() => {
                setError(null);
                archive.mutate(account.id, {
                  onSuccess: () => {
                    router.back();
                    show({
                      message: `${account.name} archived`,
                      actionLabel: 'Undo',
                      placement: 'bottom',
                      onAction: () => runUndo(() => undo.archivedAccount(qc, account.id)),
                    });
                  },
                  onError: (e) => setError(e.message),
                });
              }}
            />
          </View>
          {failed}
        </View>
      )}
      <SectionHeader
        title="Recent activity"
        action="See all"
        onAction={() => {
          // Activity lists one book, which may not be this account's
          if (shownBook !== ALL_BOOKS_ID && shownBook !== bookOf(account)) switchBook(bookOf(account));
          useFiltersStore.getState().set({ accountIds: [account.id], quick: 'All' });
          router.navigate('/activity');
        }}
      />
      {view.recent.length ? (
        <ListCard>
          {view.recent.map((t) => {
            const v = describeTransaction(t, money.categories, money.accounts, {
              today,
              quietTransfers: true,
            });
            const nameOf = (other?: string) =>
              money.accounts.find((a) => a.id === other)?.name ?? 'another account';
            const title =
              t.type !== 'transfer'
                ? t.title
                : t.accountId === account.id
                  ? `To ${nameOf(t.toAccountId)}`
                  : `From ${nameOf(t.accountId)}`;
            return (
              <TransactionRow
                key={t.id}
                view={{
                  ...v,
                  title,
                  subtitle: `${dayLabel(t.date, today)}${t.type === 'transfer' ? ' · transfer' : ''}`,
                }}
                onPress={() => router.push(`/transactions/${t.id}`)}
              />
            );
          })}
        </ListCard>
      ) : (
        <Text variant="small" color="muted">
          No activity in this account yet.
        </Text>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap6: { gap: space[6] },
  gap10: { gap: space[10] },
  kpis: { flexDirection: 'row', gap: space[10] },
  actions: { flexDirection: 'row', gap: space[10] },
});

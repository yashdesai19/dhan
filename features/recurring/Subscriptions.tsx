import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';

import {
  EmptyState,
  IconButton,
  LetterTile,
  ListCard,
  ListRow,
  Money,
  Screen,
  SheetOver,
  Skeleton,
  Text,
  TopBar,
} from '@/components';
import { useAccounts, useRecurring } from '@/data/queries';
import { LoadError } from '@/features/shared/LoadError';
import { space } from '@/theme';
import type { Recurring } from '@/types/domain';
import { dayMonth } from '@/utils/dates';
import { inr, plural } from '@/utils/format';
import { REMIND_DAYS } from '@/utils/notifications';
import { subscriptions } from '@/utils/recurring';
import { EditRecurringSheet } from './EditRecurring';

export function SubscriptionsScreen() {
  const recurring = useRecurring();
  const accounts = useAccounts().data ?? [];
  const subs = useMemo(() => subscriptions(recurring.data ?? []), [recurring.data]);
  const [editing, setEditing] = useState<Recurring | null>(null);
  const acct = (id: string) => accounts.find((a) => a.id === id)?.name.replace('Credit Card', 'Card') ?? '';

  return (
    <SheetOver
      sheet={editing ? <EditRecurringSheet item={editing} onClosed={() => setEditing(null)} /> : null}
    >
      <Screen gap={space[20]}>
        <TopBar
          title="Subscriptions"
          trailing={
            <IconButton
              icon="plus"
              accessibilityLabel="Add subscription"
              onPress={() => router.push({ pathname: '/recurring/new', params: { kind: 'subscription' } })}
            />
          }
        />
        {recurring.isLoadingError ? (
          <LoadError what="your subscriptions" onRetry={() => void recurring.refetch()} />
        ) : recurring.data && subs.count === 0 ? (
          <EmptyState
            icon="film"
            title="No subscriptions yet"
            body="Tap + to add one, like a streaming app or a gym, and see what they cost you together."
          />
        ) : (
          <>
            <View style={styles.gap6}>
              <Text variant="small" color="muted">
                {plural(subs.count, 'subscription', 'subscriptions')}
              </Text>
              <View style={styles.row}>
                {recurring.isPending ? (
                  <Skeleton width={160} height={56} />
                ) : (
                  <Money amount={subs.monthly} size="hero" />
                )}
                <Text variant="body" color="muted">
                  a month
                </Text>
              </View>
              <Text variant="meta" color="muted">{`${inr(subs.yearly)} a year`}</Text>
            </View>
            <ListCard>
              {subs.list.map((r) => (
                <ListRow
                  key={r.id}
                  leading={<LetterTile letter={r.letter ?? r.name.slice(0, 1)} />}
                  title={r.name}
                  subtitle={[`Renews ${dayMonth(r.nextDate)}`, acct(r.accountId)].filter(Boolean).join(' · ')}
                  accessibilityHint="Changes or stops it"
                  onPress={() => setEditing(r)}
                  trailing={
                    <View style={styles.right}>
                      <Text variant="body" weight="semibold" tabular>
                        {inr(r.amount)}
                      </Text>
                      <Text variant="caption" color="muted">
                        a month
                      </Text>
                    </View>
                  }
                />
              ))}
            </ListCard>
            <Text variant="meta" color="muted">
              {`Each one shows in Notifications from ${REMIND_DAYS} days before it renews.`}
            </Text>
          </>
        )}
      </Screen>
    </SheetOver>
  );
}

const styles = StyleSheet.create({
  gap6: { gap: space[6] },
  row: { flexDirection: 'row', alignItems: 'baseline', gap: space[10] },
  right: { alignItems: 'flex-end', gap: 2 },
});

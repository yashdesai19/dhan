import { useMemo, useState } from 'react';
import { Share, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import {
  Banner,
  Button,
  EmptyState,
  IconButton,
  IconTile,
  KpiTile,
  ListCard,
  ListRow,
  Money,
  RowAmount,
  Screen,
  SectionHeader,
  SheetOver,
  StickyFooter,
  Text,
  TopBar,
} from '@/components';
import { useClients, useSetClientRemoved } from '@/data/queries';
import { useMoneyData, useToday } from '@/features/shared/hooks';
import { LoadError } from '@/features/shared/LoadError';
import { useToastStore } from '@/store/ui';
import { space } from '@/theme';
import type { Client, Transaction } from '@/types/domain';
import { bookOf } from '@/utils/categories';
import { clientStatus, reminderText, statusLine } from '@/utils/clients';
import { dayLabel } from '@/utils/dates';
import { inrExact } from '@/utils/format';
import { toPaise } from '@/utils/splits';
import { sortNewestFirst } from '@/utils/summary';
import { ClientSheet } from './ClientSheet';

/** Opens the phone's share sheet (WhatsApp, email...) with what the client still has to pay. */
const remind = (c: Client) =>
  void Share.share({ message: reminderText(c) }).catch((e: Error) => {
    // On the website, closing the share sheet counts as an error too
    if (e.name === 'AbortError') return;
    useToastStore
      .getState()
      .show({
        message: 'Couldn’t share from here. Try from your phone.',
        tone: 'error',
        placement: 'footer',
      });
  });

function Bills({ client }: { client: Client }) {
  const router = useRouter();
  const { today } = useToday();
  const { bills } = clientStatus(client);
  if (!bills.length) {
    return (
      <Text variant="small" color="muted">
        No bills yet. Add what you charged for your work, and it shows here until it is paid.
      </Text>
    );
  }
  return (
    <ListCard>
      {[...bills].reverse().map(({ bill, left }) => {
        const state = left === 0 ? 'Paid' : left < bill.amount ? `${inrExact(left)} left` : 'Not paid yet';
        return (
          <ListRow
            key={bill.id}
            leading={
              <IconTile icon={left === 0 ? 'check' : 'doc'} tone={left === 0 ? 'income' : 'neutral'} />
            }
            title={bill.title}
            subtitle={`${dayLabel(bill.date, today)} · ${state}`}
            trailing={<RowAmount value={inrExact(bill.amount)} />}
            onPress={() =>
              router.push({ pathname: '/clients/[id]/bill', params: { id: client.id, billId: bill.id } })
            }
            accessibilityLabel={`${bill.title}, ${inrExact(bill.amount)}, ${dayLabel(bill.date, today)}, ${state}`}
            accessibilityHint="Opens the bill"
          />
        );
      })}
    </ListCard>
  );
}

function Payments({ client, payments }: { client: Client; payments: Transaction[] }) {
  const router = useRouter();
  const { today } = useToday();
  const { accounts, loading } = useMoneyData('all');
  // What came into a book that is closed now counts, but its entries are out of the lists
  const elsewhere = toPaise(client.received - payments.reduce((s, t) => s + t.amount, 0));
  return (
    <>
      {payments.length ? (
        <ListCard>
          {payments.map((t) => {
            const account = accounts.find((a) => a.id === t.accountId)?.name ?? '';
            const own = t.title !== client.name;
            const line = [dayLabel(t.date, today), own ? account : '', t.note].filter(Boolean).join(' · ');
            const title = own ? t.title : `Received in ${account}`;
            return (
              <ListRow
                key={t.id}
                leading={<IconTile icon="income" tone="income" />}
                title={title}
                subtitle={line}
                trailing={<RowAmount value={inrExact(t.amount, 'plus')} color="income" />}
                onPress={() => router.push(`/transactions/${t.id}`)}
                accessibilityLabel={`${title}, ${inrExact(t.amount)}, ${line}`}
                accessibilityHint="Opens details"
              />
            );
          })}
        </ListCard>
      ) : null}
      {loading ? null : elsewhere > 0 ? (
        <Text variant="small" color="muted">
          {`${inrExact(elsewhere)} more came into a book that is closed now.`}
        </Text>
      ) : payments.length ? null : (
        <Text variant="small" color="muted">
          Nothing received yet.
        </Text>
      )}
    </>
  );
}

export function ClientDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { today } = useToday();
  const clients = useClients();
  const { transactions } = useMoneyData('all');
  const setRemoved = useSetClientRemoved();
  const [editing, setEditing] = useState(false);
  const c = clients.data?.find((x) => x.id === id);
  const payments = useMemo(
    () => sortNewestFirst(transactions.filter((t) => t.clientId === id)),
    [transactions, id],
  );

  if (!c) {
    return (
      <Screen>
        <TopBar title="Client" />
        {clients.isPending ? null : clients.isLoadingError ? (
          <LoadError what="this client" onRetry={() => void clients.refetch()} />
        ) : (
          <EmptyState icon="users" title="Client not found" body="Look for it in your list of clients." />
        )}
      </Screen>
    );
  }
  const status = clientStatus(c);
  const { billed, received, pending } = status;

  return (
    <SheetOver
      sheet={
        editing ? (
          <ClientSheet
            client={c}
            bookId={bookOf(c)}
            onRemoved={() => router.back()}
            onClosed={() => setEditing(false)}
          />
        ) : null
      }
    >
      <Screen
        bottom="footer"
        gap={space[20]}
        overlay={
          <StickyFooter>
            {c.removed ? (
              <Button
                label="Bring back"
                loading={setRemoved.isPending}
                onPress={() => setRemoved.mutate({ id: c.id, removed: false })}
              />
            ) : (
              <View style={styles.row}>
                <Button
                  label="Add bill"
                  kind="secondary"
                  grow
                  onPress={() => router.push(`/clients/${c.id}/bill`)}
                />
                <Button
                  label="Add payment"
                  grow
                  accessibilityHint={`Money received from ${c.name}`}
                  onPress={() => router.push({ pathname: '/add/income', params: { clientId: c.id } })}
                />
              </View>
            )}
          </StickyFooter>
        }
      >
        <TopBar
          title={c.name}
          trailing={
            c.removed ? undefined : (
              <IconButton icon="edit" accessibilityLabel="Edit client" onPress={() => setEditing(true)} />
            )
          }
        />
        {setRemoved.error ? (
          <Banner icon="alert" tone="error">
            {setRemoved.error.message}
          </Banner>
        ) : c.removed ? (
          <Banner icon="archive" tone="neutral">
            You removed this client, so nothing here counts in what you are owed.
          </Banner>
        ) : null}
        <View style={styles.gap6}>
          <Text variant="small" color="muted">
            {pending < 0 ? 'Paid ahead' : 'Pending'}
          </Text>
          <Money amount={Math.abs(pending)} exact size="hero" />
          <Text variant="meta" color="muted">
            {statusLine(status, today)}
          </Text>
        </View>
        <View style={styles.row}>
          <KpiTile label="Billed" value={inrExact(billed)} />
          <KpiTile label="Received" value={inrExact(received)} />
        </View>
        {pending > 0 && !c.removed ? (
          <Button
            label="Send a reminder"
            kind="secondary"
            size="md"
            icon="send"
            accessibilityHint="Opens your apps to send it with"
            onPress={() => remind(c)}
          />
        ) : null}
        <SectionHeader title="Bills" />
        <Bills client={c} />
        <SectionHeader title="Payments" />
        <Payments client={c} payments={payments} />
      </Screen>
    </SheetOver>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space[10] },
  gap6: { gap: space[6] },
});

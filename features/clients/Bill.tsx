import { useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';

import {
  Banner,
  Button,
  EmptyState,
  ListCard,
  Screen,
  SelectRow,
  SheetOver,
  StickyFooter,
  Text,
  TextField,
  TopBar,
} from '@/components';
import { useClients, useRemoveBill, useSaveBill } from '@/data/queries';
import { undo } from '@/data/queries/actions';
import { DateSheet } from '@/features/shared/DateSheet';
import { useToday } from '@/features/shared/hooks';
import { LoadError } from '@/features/shared/LoadError';
import { runUndo } from '@/features/shared/undo';
import { useToastStore } from '@/store/ui';
import { space } from '@/theme';
import type { Client, ClientBill } from '@/types/domain';
import { dateLabel } from '@/utils/dates';
import { inrExact } from '@/utils/format';
import { rupeeText, rupeeValue } from '@/utils/keypad';

function BillForm({ client, bill }: { client: Client; bill?: ClientBill }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { today } = useToday();
  const save = useSaveBill();
  const remove = useRemoveBill();
  const show = useToastStore((s) => s.show);
  const [title, setTitle] = useState(bill?.title ?? '');
  const [amount, setAmount] = useState(bill ? rupeeText(bill.amount) : '');
  const [date, setDate] = useState(bill?.date ?? today);
  const [pickingDate, setPickingDate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onError = (e: Error) => setError(e.message);

  const submit = () => {
    setError(null);
    save.mutate(
      { clientId: client.id, id: bill?.id, bill: { title, amount: rupeeValue(amount), date } },
      {
        onSuccess: (b) => {
          router.back();
          show({
            message: bill ? 'Bill saved' : `${b.title} ${inrExact(b.amount)} billed to ${client.name}`,
            placement: 'footer',
          });
        },
        onError,
      },
    );
  };
  const drop = (b: ClientBill) => {
    setError(null);
    remove.mutate(
      { clientId: client.id, id: b.id },
      {
        onSuccess: () => {
          router.back();
          show({
            message: `${b.title} deleted`,
            actionLabel: 'Undo',
            placement: 'footer',
            onAction: () => runUndo(() => undo.removedBill(qc, client.id, b)),
          });
        },
        onError,
      },
    );
  };

  return (
    <SheetOver
      sheet={
        pickingDate ? (
          <DateSheet value={date} onPick={setDate} onClosed={() => setPickingDate(false)} />
        ) : null
      }
    >
      <Screen
        bottom="footer"
        gap={space[20]}
        keyboard
        overlay={
          <StickyFooter>
            <Button
              label={bill ? 'Save bill' : 'Add bill'}
              onPress={submit}
              loading={save.isPending}
              disabled={!title.trim() || !(rupeeValue(amount) > 0) || remove.isPending}
            />
          </StickyFooter>
        }
      >
        <TopBar variant="modal" title={bill ? 'Edit bill' : `Bill ${client.name}`} />
        <TextField
          label="What is it for?"
          value={title}
          onChangeText={setTitle}
          placeholder="Website design"
          maxLength={100}
        />
        <TextField
          label="Amount"
          value={amount}
          onChangeText={(v) => setAmount(rupeeText(v))}
          keyboardType="decimal-pad"
          placeholder="₹0"
        />
        <ListCard>
          <SelectRow
            label="Date"
            value={dateLabel(date, today)}
            icon="calendar"
            onPress={() => setPickingDate(true)}
          />
        </ListCard>
        <Text variant="meta" color="muted">
          {`A bill adds to what ${client.name} has to pay. It becomes income when the payment comes in.`}
        </Text>
        {error ? (
          <Banner icon="alert" tone="error">
            {error}
          </Banner>
        ) : null}
        {bill ? (
          <Button
            label="Delete bill"
            kind="ghost"
            size="sm"
            loading={remove.isPending}
            onPress={() => drop(bill)}
          />
        ) : null}
      </Screen>
    </SheetOver>
  );
}

/** Bill a client for work, or correct a bill. */
export function BillScreen() {
  const { id, billId } = useLocalSearchParams<{ id: string; billId?: string }>();
  const clients = useClients();
  const client = clients.data?.find((c) => c.id === id);
  const listed = client?.bills.find((b) => b.id === billId);
  // Kept once found: a deleted bill leaves the list while its form is still finishing
  const [bill, setBill] = useState(listed);
  if (listed && !bill) setBill(listed);
  if (client && (bill || !billId)) return <BillForm client={client} bill={bill} />;
  return (
    <Screen>
      <TopBar variant="modal" title="Bill" />
      {clients.isPending ? null : clients.isLoadingError ? (
        <LoadError what="this bill" onRetry={() => void clients.refetch()} />
      ) : (
        <EmptyState icon="doc" title="Bill not found" body="It may have been deleted." />
      )}
    </Screen>
  );
}

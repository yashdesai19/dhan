// Add, edit or remove a client, and choose the one a payment came from.
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';

import {
  Button,
  ChipGroup,
  ConfirmSheet,
  Icon,
  IconTile,
  ListCard,
  ListRow,
  RowAmount,
  SectionLabel,
  Sheet,
  TextField,
  useSheet,
} from '@/components';
import { useCreateClient, useSetClientRemoved, useUpdateClient } from '@/data/queries';
import { undo } from '@/data/queries/actions';
import { useActiveBook } from '@/features/shared/hooks';
import { runUndo } from '@/features/shared/undo';
import { useToastStore } from '@/store/ui';
import { iconSize, space } from '@/theme';
import type { Client, ID } from '@/types/domain';
import { bookOf } from '@/utils/categories';
import { clientStatus } from '@/utils/clients';
import { inrExact } from '@/utils/format';
import { useBookClients } from './useBookClients';

interface FormProps {
  /** The one to edit. Without it, a new one is added. */
  client?: Client;
  /** The book a new one starts in. */
  bookId: ID;
  onSaved?: (client: Client) => void;
  onRemoved?: () => void;
}

function Form({ client, bookId, onSaved, onRemoved }: FormProps) {
  const { close } = useSheet();
  const qc = useQueryClient();
  const { books, hasBusiness } = useActiveBook();
  const create = useCreateClient();
  const update = useUpdateClient();
  const setRemoved = useSetClientRemoved();
  const show = useToastStore((s) => s.show);
  const [name, setName] = useState(client?.name ?? '');
  const [book, setBook] = useState(client ? bookOf(client) : bookId);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onError = (e: Error) => {
    setRemoving(false);
    setError(e.message);
  };

  if (client && removing) {
    const { pending } = clientStatus(client);
    return (
      <ConfirmSheet
        icon="archive"
        tone="neutral"
        title={`Remove ${client.name}?`}
        body={
          (pending > 0
            ? `${inrExact(pending)} is still pending, and stops counting in what you are owed. `
            : '') + 'Bills and payments are kept: bring the client back whenever you like.'
        }
        confirmLabel="Remove client"
        cancelLabel="Keep"
        loading={setRemoved.isPending}
        onConfirm={() =>
          setRemoved.mutate(
            { id: client.id, removed: true },
            {
              onSuccess: () =>
                close(() => {
                  onRemoved?.();
                  show({
                    message: `${client.name} removed`,
                    actionLabel: 'Undo',
                    placement: 'bottom',
                    onAction: () => runUndo(() => undo.removedClient(qc, client.id)),
                  });
                }),
              onError,
            },
          )
        }
      />
    );
  }

  const save = () => {
    setError(null);
    const done = {
      onSuccess: (c: Client) => {
        onSaved?.(c);
        close();
      },
      onError,
    };
    if (client) update.mutate({ id: client.id, client: { name, bookId: book } }, done);
    else create.mutate({ name, bookId: book }, done);
  };

  return (
    <>
      <TextField
        label="Client name"
        value={name}
        onChangeText={setName}
        placeholder="Sharma Traders"
        maxLength={60}
        error={error}
      />
      {hasBusiness ? (
        <View style={styles.group}>
          <SectionLabel>Book</SectionLabel>
          <ChipGroup
            options={books.map((b) => ({ value: b.id, label: b.name }))}
            selected={[book]}
            onChange={([v]) => v && setBook(v)}
          />
        </View>
      ) : null}
      <Button
        label={client ? 'Save client' : 'Add client'}
        disabled={!name.trim()}
        loading={create.isPending || update.isPending}
        onPress={save}
      />
      {client ? (
        <Button label="Remove client" kind="ghost" size="sm" onPress={() => setRemoving(true)} />
      ) : null}
    </>
  );
}

export function ClientSheet({ onClosed, ...form }: FormProps & { onClosed: () => void }) {
  const title = form.client ? 'Edit client' : 'New client';
  return (
    <Sheet title={title} label={title} onClosed={onClosed} scroll>
      <Form {...form} />
    </Sheet>
  );
}

interface PickerProps {
  value?: ID;
  /** The book a new client starts in. */
  bookId: ID;
  onPick: (client?: Client) => void;
  onClosed: () => void;
}

function Choices({ value, onPick, onAdd }: Pick<PickerProps, 'value' | 'onPick'> & { onAdd: () => void }) {
  const { close } = useSheet();
  const { books, hasBusiness } = useActiveBook();
  const { open } = useBookClients();
  const pick = (c?: Client) => {
    onPick(c);
    close();
  };
  return (
    <>
      {books.map((b) => {
        const clients = open.filter((c) => bookOf(c) === b.id);
        if (!clients.length) return null;
        return (
          <View key={b.id} style={styles.group}>
            {hasBusiness ? <SectionLabel>{b.name}</SectionLabel> : null}
            <ListCard>
              {clients.map((c) => {
                const { pending } = clientStatus(c);
                const owes = pending > 0 ? `${inrExact(pending)} pending` : undefined;
                return (
                  <ListRow
                    key={c.id}
                    title={c.name}
                    pad={10}
                    trailing={
                      <View style={styles.trailing}>
                        {owes ? <RowAmount value={inrExact(pending)} note="pending" /> : null}
                        {c.id === value ? <Icon name="check" size={iconSize.lg} color="primary" /> : null}
                      </View>
                    }
                    accessibilityLabel={[c.name, owes, c.id === value ? 'selected' : '']
                      .filter(Boolean)
                      .join(', ')}
                    onPress={() => pick(c)}
                  />
                );
              })}
            </ListCard>
          </View>
        );
      })}
      <ListCard>
        <ListRow
          leading={<IconTile icon="plus" size="sm" tone="primary" />}
          title="Add client"
          pad={10}
          onPress={onAdd}
        />
        {value ? (
          <ListRow
            leading={<IconTile icon="close" size="sm" />}
            title="Not from a client"
            pad={10}
            onPress={() => pick()}
          />
        ) : null}
      </ListCard>
    </>
  );
}

/** Whose payment it is: one of the clients, a new one, or nobody. */
export function ClientPicker({ value, bookId, onPick, onClosed }: PickerProps) {
  const none = useBookClients().open.length === 0;
  const [adding, setAdding] = useState(none);
  const title = adding ? 'New client' : 'Who paid?';
  return (
    <Sheet title={title} label={title} onClosed={onClosed} scroll>
      {adding ? (
        <Form bookId={bookId} onSaved={onPick} />
      ) : (
        <Choices value={value} onPick={onPick} onAdd={() => setAdding(true)} />
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[10] },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: space[10] },
});

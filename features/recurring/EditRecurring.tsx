import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Sheet, Text, TextField, useSheet } from '@/components';
import { nextDueDate } from '@/data/api/mappers';
import { useStopRecurring, useUpdateRecurring } from '@/data/queries';
import { useToday } from '@/features/shared/hooks';
import { useToastStore } from '@/store/ui';
import { space } from '@/theme';
import type { Recurring } from '@/types/domain';
import { dayMonth } from '@/utils/dates';
import { rupeeText, rupeeValue } from '@/utils/keypad';

function Body({ item }: { item: Recurring }) {
  const { close } = useSheet();
  const { today } = useToday();
  const update = useUpdateRecurring();
  const stop = useStopRecurring();
  const show = useToastStore((s) => s.show);
  const [name, setName] = useState(item.name);
  const [amount, setAmount] = useState(rupeeText(item.amount));
  // Its own day, not the next date's: a bill of the 31st falls on the 30th in a shorter month
  const startDay = item.day ?? Number(item.nextDate.slice(8, 10));
  const [day, setDay] = useState(String(startDay));
  const [error, setError] = useState<string | null>(null);

  const dayNum = Number(day);
  const validDay = Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= 31;
  const moved = validDay && dayNum !== startDay;
  // In the month it was due anyway, so a new day never adds a second entry to a month already done
  const sameMonth = nextDueDate(dayNum, `${item.nextDate.slice(0, 7)}-01`);
  const nextDate = !moved ? item.nextDate : sameMonth >= today ? sameMonth : nextDueDate(dayNum, today);
  const onError = (e: Error) => setError(e.message);

  return (
    <>
      <TextField label="Name" value={name} onChangeText={setName} maxLength={150} error={error} />
      <TextField
        label="Amount each month"
        value={amount}
        onChangeText={(v) => setAmount(rupeeText(v))}
        keyboardType="decimal-pad"
      />
      <TextField
        label="Day of the month"
        value={day}
        onChangeText={(v) => setDay(v.replace(/\D/g, '').slice(0, 2))}
        keyboardType="number-pad"
        hint={validDay ? `Next on ${dayMonth(nextDate)}` : 'Pick a day from 1 to 31.'}
      />
      <Button
        label="Save changes"
        disabled={!name.trim() || !(rupeeValue(amount) > 0) || !validDay}
        loading={update.isPending}
        onPress={() =>
          update.mutate(
            {
              id: item.id,
              patch: {
                name: name.trim(),
                amount: rupeeValue(amount),
                ...(moved ? { nextDate, day: dayNum } : {}),
              },
            },
            { onSuccess: () => close(), onError },
          )
        }
      />
      <View style={styles.stop}>
        <Button
          label="Stop repeating"
          kind="ghost"
          size="sm"
          loading={stop.isPending}
          onPress={() =>
            stop.mutate(item.id, {
              onSuccess: () =>
                close(() => show({ message: `${item.name} won’t repeat any more`, placement: 'bottom' })),
              onError,
            })
          }
        />
        <Text variant="meta" color="muted" align="center">
          {item.auto
            ? 'Entries already added stay as they are.'
            : 'This is a reminder: it doesn’t add an entry by itself.'}
        </Text>
      </View>
    </>
  );
}

/** Change or stop a repeating payment or income. */
export function EditRecurringSheet({ item, onClosed }: { item: Recurring; onClosed: () => void }) {
  return (
    <Sheet title={item.name} label={`Edit ${item.name}`} onClosed={onClosed} scroll>
      <Body item={item} />
    </Sheet>
  );
}

const styles = StyleSheet.create({ stop: { gap: space[6] } });

import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';

import {
  Avatar,
  Banner,
  Button,
  ChipGroup,
  Icon,
  Money,
  SectionLabel,
  Sheet,
  Text,
  TextButton,
  TextField,
  useSheet,
} from '@/components';
import { useSettle } from '@/data/queries';
import { iconSize, space } from '@/theme';
import type { SettlementMethod } from '@/types/domain';
import { inrExact } from '@/utils/format';
import { rupeeText, rupeeValue } from '@/utils/keypad';
import { ME, useSplits } from './useSplits';

const METHODS: { value: SettlementMethod; label: string }[] = [
  { value: 'upi', label: 'UPI' },
  { value: 'cash', label: 'Cash' },
  { value: 'bank', label: 'Bank transfer' },
];

function Body() {
  const { personId } = useLocalSearchParams<{ personId: string }>();
  const { close } = useSheet();
  const s = useSplits();
  const settle = useSettle();
  const p = s.person(personId ?? '');
  const balance = s.overall.byPerson[personId ?? ''] ?? 0;
  const pay = balance < 0;
  const full = Math.abs(balance);
  /** What is typed for a part of it; null means all of it. */
  const [partial, setPartial] = useState<string | null>(null);
  const [method, setMethod] = useState<SettlementMethod>('upi');
  const amount = partial === null ? full : rupeeValue(partial);
  const me = s.person(ME);

  if (!s.loading && full === 0) {
    return (
      <>
        <Text variant="body" color="muted" align="center">
          {`You and ${p.name} are all square. There’s nothing to settle.`}
        </Text>
        <Button label="Done" onPress={() => close()} />
      </>
    );
  }

  return (
    <>
      <View style={styles.people} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Avatar
          initials={pay ? me.initials : p.initials}
          tone={pay ? me.avatarTone : p.avatarTone}
          size="hero"
        />
        <Icon name="transfer" size={iconSize.xxl} color="muted" />
        <Avatar
          initials={pay ? p.initials : me.initials}
          tone={pay ? p.avatarTone : me.avatarTone}
          size="hero"
        />
      </View>
      <View style={styles.center}>
        <Text variant="body" color="muted">
          {pay ? `You pay ${p.name}` : `${p.name} pays you`}
        </Text>
        <Money amount={amount} size="hero" />
        {partial === null ? (
          <TextButton
            label={pay ? 'Pay part of it' : 'They paid part of it'}
            size="sm"
            onPress={() => setPartial(rupeeText(full))}
          />
        ) : (
          <View style={styles.partial}>
            <TextField
              label="Amount"
              value={partial}
              onChangeText={(v) => setPartial(rupeeText(rupeeValue(rupeeText(v)) > full ? full : v))}
              keyboardType="decimal-pad"
              hint={`Up to ${inrExact(full)}`}
              autoFocus
            />
          </View>
        )}
      </View>
      <View style={styles.gap10}>
        <SectionLabel>Paid with</SectionLabel>
        <ChipGroup options={METHODS} selected={[method]} onChange={([v]) => v && setMethod(v)} />
      </View>
      <Banner icon="info" tone="neutral">
        DHAN records this payment. It doesn’t move any money.
      </Banner>
      {settle.error ? (
        <Banner icon="alert" tone="error">
          {settle.error.message}
        </Banner>
      ) : null}
      <Button
        label={`Record ${inrExact(amount)} payment`}
        disabled={amount <= 0}
        loading={settle.isPending}
        onPress={() =>
          settle.mutate(
            { withId: p.id, amount, method, direction: pay ? 'pay' : 'receive' },
            {
              onSuccess: (st) =>
                close(() =>
                  router.push({
                    pathname: '/splits/settled',
                    params: {
                      personId: p.id,
                      amount: String(st.amount),
                      method: st.method,
                      settlementId: st.id,
                    },
                  }),
                ),
            },
          )
        }
      />
    </>
  );
}

export function SettleUpSheet() {
  return (
    <Sheet title="Settle up" label="Settle up">
      <Body />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  people: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[14],
    paddingVertical: space[6],
  },
  center: { alignItems: 'center', gap: space[6] },
  partial: { alignSelf: 'stretch' },
  gap10: { gap: space[10] },
});

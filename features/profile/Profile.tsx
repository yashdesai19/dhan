import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import {
  Avatar,
  Banner,
  ListCard,
  Screen,
  SelectRow,
  Text,
  TextButton,
  TextField,
  TopBar,
} from '@/components';
import { useUpdateProfile, useUser } from '@/data/queries';
import { useToastStore } from '@/store/ui';
import { space } from '@/theme';
import { monthShortYear } from '@/utils/dates';
import { initials } from '@/utils/format';

export function ProfileScreen() {
  const router = useRouter();
  const user = useUser().data;
  const update = useUpdateProfile();
  const show = useToastStore((s) => s.show);
  // Null until something is typed: a refresh of the profile must not undo it
  const [typed, setTyped] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const name = typed ?? user?.name ?? '';

  const nameError = touched && !name.trim() ? 'Enter your name.' : null;
  const save = () => {
    setTouched(true);
    if (!user || !name.trim() || update.isPending) return;
    update.mutate(
      { name: name.trim(), email: user.email },
      {
        onSuccess: () => {
          router.back();
          show({ message: 'Profile saved' });
        },
      },
    );
  };

  return (
    <Screen keyboard gap={space[20]}>
      <TopBar title="Profile" trailing={<TextButton label="Save" onPress={save} />} />
      <View style={styles.head}>
        <Avatar initials={name.trim() ? initials(name) : (user?.initials ?? '')} size="large" />
        <Text variant="meta" color="muted">
          {user ? `Member since ${monthShortYear(user.memberSince)}` : ''}
        </Text>
      </View>
      <View style={styles.fields}>
        <TextField
          label="Full name"
          value={name}
          onChangeText={setTyped}
          maxLength={100}
          error={nameError}
          autoComplete="name"
          textContentType="name"
        />
        <TextField
          label="Email"
          value={user?.email ?? ''}
          editable={false}
          hint="Your sign-in email can’t be changed here."
        />
      </View>
      {update.error ? (
        <Banner icon="alert" tone="error">
          {update.error.message}
        </Banner>
      ) : null}
      <ListCard>
        <SelectRow icon="rupee" label="Currency" value="₹ INR" />
        <SelectRow icon="calendar" label="Month starts on" value="1st" />
      </ListCard>
      <View style={styles.center}>
        <TextButton
          label="Delete my account"
          color="expense"
          onPress={() => router.push('/delete-account')}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { alignItems: 'center', gap: space[10] },
  fields: { gap: space[14] },
  center: { alignItems: 'center' },
});

import { useState } from 'react';
import { router } from 'expo-router';

import { ConfirmSheet, Sheet, TextField, useSheet } from '@/components';
import { useDeleteAccount } from '@/data/queries';
import { useSessionStore } from '@/store/session';
import { forgetUser } from '@/store/reset';
import { useToastStore } from '@/store/ui';

function Body() {
  const { close } = useSheet();
  const signOut = useSessionStore((s) => s.signOut);
  const show = useToastStore((s) => s.show);
  const del = useDeleteAccount();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const confirm = () => {
    if (!password) {
      setError('Enter your password to confirm.');
      return;
    }
    setError(null);
    del.mutate(password, {
      onSuccess: () =>
        close(() => {
          // Navigate first, then clear the session, so the (app) guard doesn't race this.
          router.replace('/login');
          setTimeout(() => {
            signOut();
            forgetUser();
            show({ message: 'Your account has been deleted', placement: 'bottom' });
          }, 0);
        }),
      onError: (e) => setError(e instanceof Error ? e.message : 'Could not delete. Try again.'),
    });
  };

  return (
    <ConfirmSheet
      icon="trash"
      title="Delete your account?"
      body="This permanently erases your accounts, transactions, budgets, goals and everything else in DHAN. It can’t be undone. Groups you share with others keep their history under “Deleted user”."
      confirmLabel="Delete forever"
      cancelLabel="Keep my account"
      loading={del.isPending}
      onConfirm={confirm}
    >
      <TextField
        label="Password"
        value={password}
        onChangeText={(v) => {
          setPassword(v);
          if (error) setError(null);
        }}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="current-password"
        textContentType="password"
        error={error}
      />
    </ConfirmSheet>
  );
}

export function DeleteAccountSheet() {
  return (
    <Sheet label="Delete account confirmation">
      <Body />
    </Sheet>
  );
}

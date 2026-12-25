// Log in (+ error state), Sign up, Forgot password, Reset code sent, Create first account.
// Mock/local only: no auth service is called (spec §0).
import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, View, type TextInput } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import {
  AppleLogo,
  GoogleLogo,
  Banner,
  Button,
  CheckboxBox,
  EmptyState,
  Logo,
  Screen,
  StickyFooter,
  Text,
  TextButton,
  TextField,
  TopBar,
  Touchable,
} from '@/components';
import { isApiMode, MOCK_PASSWORD } from '@/data/repositories';

// The demo build pre-fills its sample account; a real account starts blank.
const demo = <T,>(value: T, blank: T): T => (isApiMode ? blank : value);
// How long the server pauses sign-in after too many wrong passwords (the demo pauses for 5)
const PAUSE_MINUTES = isApiMode ? 15 : 5;
import { useAccounts, useRequestReset, useSignIn, useSignUp, useUpsertAccount } from '@/data/queries';
import { useSessionStore } from '@/store/session';
import { useToastStore } from '@/store/ui';
import { layout, space, useColors } from '@/theme';
import type { AccountType } from '@/types/domain';
import { rupeeText, rupeeValue } from '@/utils/keypad';
import { AccountTypeGrid } from '@/features/accounts/AccountTypeGrid';
import { TYPE_SUBTITLE } from '@/features/accounts/describe';
import { LEGAL_URL } from '@/data/api/config';
import { EmailField, PasswordField } from './fields';

/** Room for Forgot password and the button, so they aren't behind the keyboard while typing. */
const BUTTON_BELOW = 150;

const WORDS = ['No', 'One', 'Two', 'Three'];

function Divider() {
  const c = useColors();
  return (
    <View style={styles.or}>
      <View style={[styles.orLine, { backgroundColor: c.line }]} />
      <Text variant="meta" color="muted">
        or
      </Text>
      <View style={[styles.orLine, { backgroundColor: c.line }]} />
    </View>
  );
}

export function LoginScreen() {
  const c = useColors();
  const router = useRouter();
  const showToast = useToastStore((s) => s.show);
  const signIn = useSignIn();
  const startSession = useSessionStore((s) => s.signIn);
  const [email, setEmail] = useState(demo('yash@example.com', ''));
  const [password, setPassword] = useState(demo(MOCK_PASSWORD, ''));
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const passwordBox = useRef<TextInput>(null);

  // What was wrong is being put right: the message must not stay on what is typed now
  const typing = () => {
    setEmailError(null);
    setPwError(null);
    setFailure(null);
  };

  const submit = () => {
    // The keyboard's Go can be pressed again meanwhile, and each try counts towards the pause
    if (signIn.isPending) return;
    typing();
    if (!email.trim()) return setEmailError('Enter your email.');
    if (!password) return setPwError('Enter your password.');
    signIn.mutate(
      { email, password },
      {
        onSuccess: () => {
          setAttemptsLeft(null);
          startSession();
          router.replace('/(tabs)');
        },
        onError: (e) => {
          const n = Number(e.message);
          if (!Number.isFinite(n)) return setFailure(e.message);
          setAttemptsLeft(n);
          setPwError(
            password === password.trim()
              ? 'That password doesn’t match. Try again or reset it.'
              : 'That password doesn’t match. It starts or ends with a space: is that right?',
          );
        },
      },
    );
  };

  return (
    <Screen
      top="stack"
      gutter={layout.gutterAuth}
      gap={space[16]}
      keyboard
      revealBelow={BUTTON_BELOW}
      contentStyle={authCentered}
    >
      <View style={styles.heroTop}>
        <Logo size={48} radius={14} />
        <Text variant="displayXl" accessibilityRole="header">
          Welcome back
        </Text>
        <Text variant="bodyLg" color="muted">
          Log in to see where your money stands.
        </Text>
      </View>
      {attemptsLeft !== null ? (
        <Banner icon="alert" tone="error">
          {attemptsLeft > 0
            ? `${WORDS[attemptsLeft] ?? attemptsLeft} attempt${attemptsLeft === 1 ? '' : 's'} left before we pause sign-in for ${PAUSE_MINUTES} minutes.`
            : `Sign-in is paused for ${PAUSE_MINUTES} minutes. Reset your password to get back in now.`}
        </Banner>
      ) : null}
      <EmailField
        value={email}
        onChangeText={(v) => {
          setEmail(v);
          typing();
        }}
        error={emailError}
        next={passwordBox}
      />
      <PasswordField
        ref={passwordBox}
        value={password}
        onChangeText={(v) => {
          setPassword(v);
          typing();
        }}
        error={pwError}
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      <View style={styles.forgot}>
        <TextButton label="Forgot password?" size="sm" onPress={() => router.push('/forgot-password')} />
      </View>
      {/* Under the boxes, so they stay put when it goes */}
      {failure ? (
        <Banner icon="alert" tone="error">
          {failure}
        </Banner>
      ) : null}
      <Button label="Log in" onPress={submit} loading={signIn.isPending} />
      <Divider />
      <Button
        label="Continue with Google"
        kind="secondary"
        leading={<GoogleLogo size={20} />}
        accessibilityHint="Sign in with your Google account"
        onPress={() =>
          showToast({
            message: 'Google sign-in is coming in the next update.',
            placement: 'bottom',
          })
        }
      />
      <Button
        label="Continue with Apple"
        kind="secondary"
        leading={<AppleLogo size={20} color={c.ink} />}
        accessibilityHint="Sign in with your Apple account"
        onPress={() =>
          showToast({
            message: 'Apple sign-in is coming in the next update.',
            placement: 'bottom',
          })
        }
      />
      <View style={styles.inline}>
        <Text variant="body" color="muted">
          New to DHAN?
        </Text>
        <TextButton label="Create an account" onPress={() => router.push('/sign-up')} />
      </View>
    </Screen>
  );
}

const openLegal = (page: 'terms' | 'privacy') =>
  void Linking.openURL(`${LEGAL_URL}/${page}.html`).catch(() => undefined);

function strength(pw: string): number {
  return [pw.length >= 8, /\d/.test(pw), /[^A-Za-z0-9]/.test(pw), /[A-Z]/.test(pw)].filter(Boolean).length;
}

export function SignUpScreen() {
  const c = useColors();
  const router = useRouter();
  const signUp = useSignUp();
  const [name, setName] = useState(demo('Yash Desai', ''));
  const [email, setEmail] = useState(demo('yash@example.com', ''));
  const [password, setPassword] = useState(demo('dhan-2026-secure', ''));
  const emailBox = useRef<TextInput>(null);
  const passwordBox = useRef<TextInput>(null);
  // Consent is the user's to give: the box starts unticked
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const score = strength(password);
  // Nothing typed yet is not a weak password: say what's needed instead of warning
  const label = !password
    ? 'Use at least 8 characters'
    : score >= 3
      ? 'Strong password'
      : score === 2
        ? 'Fair password'
        : 'Weak password';

  const submit = () => {
    setError(null);
    if (!agree) {
      setError('Please agree to the Terms to continue.');
      return;
    }
    signUp.mutate(
      { name, email, password },
      { onSuccess: () => router.push('/create-first-account'), onError: (e) => setError(e.message) },
    );
  };

  return (
    <Screen top="stack" gutter={layout.gutterAuth} gap={space[20]} keyboard contentStyle={authCentered}>
      <TopBar onBack={() => (router.canGoBack() ? router.back() : router.replace('/onboarding'))} />
      <View style={styles.gap10}>
        <Text variant="display" accessibilityRole="header">
          Create your account
        </Text>
        <Text variant="bodyLg" color="muted">
          Takes under a minute. No bank login needed.
        </Text>
      </View>
      <TextField
        label="Full name"
        value={name}
        onChangeText={setName}
        autoComplete="name"
        textContentType="name"
        autoCapitalize="words"
        maxLength={100}
        next={emailBox}
      />
      <EmailField ref={emailBox} value={email} onChangeText={setEmail} next={passwordBox} />
      <View style={styles.gap8}>
        <PasswordField
          ref={passwordBox}
          value={password}
          onChangeText={setPassword}
          autoComplete="new-password"
          textContentType="newPassword"
        />
        <View style={styles.meter} accessible accessibilityLabel={label}>
          {[0, 1, 2, 3].map((i) => (
            <View
              key={i}
              style={[
                styles.meterBar,
                { backgroundColor: i < score ? (score >= 3 ? c.primary : c.warn) : c.track },
              ]}
            />
          ))}
        </View>
        <Text
          variant="meta"
          weight="medium"
          color={!password ? 'muted' : score >= 3 ? 'primary' : 'warnText'}
        >
          {label}
        </Text>
      </View>
      <Touchable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: agree }}
        accessibilityLabel="I agree to the Terms and Privacy Policy"
        onPress={() => setAgree(!agree)}
        style={styles.terms}
      >
        <CheckboxBox checked={agree} size={22} radius={6} />
        <Text variant="small" color="muted" style={styles.flex}>
          I agree to the{' '}
          <Text variant="small" color="primary" onPress={() => openLegal('terms')}>
            Terms
          </Text>{' '}
          and{' '}
          <Text variant="small" color="primary" onPress={() => openLegal('privacy')}>
            Privacy Policy
          </Text>
          .
        </Text>
      </Touchable>
      {error ? (
        <Banner icon="alert" tone="error">
          {error}
        </Banner>
      ) : null}
      <Button label="Create account" onPress={submit} loading={signUp.isPending} />
      <View style={styles.inline}>
        <Text variant="body" color="muted">
          Already have an account?
        </Text>
        <TextButton label="Log in" onPress={() => router.replace('/login')} />
      </View>
    </Screen>
  );
}

export function ForgotPasswordScreen() {
  const router = useRouter();
  const reset = useRequestReset();
  const [email, setEmail] = useState(demo('yash@example.com', ''));
  const [error, setError] = useState<string | null>(null);
  const send = () => {
    if (reset.isPending) return;
    setError(null);
    reset.mutate(email.trim(), {
      onSuccess: (sent) => router.push({ pathname: '/forgot-password-sent', params: { email: sent.email } }),
      onError: (e) => setError(e.message),
    });
  };
  return (
    <Screen top="stack" gutter={layout.gutterAuth} gap={space[24]} keyboard contentStyle={authCentered}>
      <TopBar />
      <View style={styles.gap10}>
        <Text variant="display" accessibilityRole="header">
          Reset your password
        </Text>
        <Text variant="bodyLg" color="muted">
          Enter the email you signed up with. We’ll send a code to set a new password.
        </Text>
      </View>
      <EmailField
        value={email}
        onChangeText={(v) => {
          setEmail(v);
          setError(null);
        }}
        autoFocus
        error={error}
        returnKeyType="send"
        onSubmitEditing={send}
      />
      <Button label="Send reset code" loading={reset.isPending} onPress={send} />
    </Screen>
  );
}

export function ForgotSentScreen() {
  const router = useRouter();
  const { email = demo('yash@example.com', '') } = useLocalSearchParams<{ email: string }>();
  const showToast = useToastStore((s) => s.show);
  const resend = useRequestReset();
  const [secs, setSecs] = useState(42);
  useEffect(() => {
    if (secs <= 0) return;
    const t = setTimeout(() => setSecs(secs - 1), 1000);
    return () => clearTimeout(t);
  }, [secs]);
  return (
    <Screen top="stack" gutter={layout.gutterAuth} scroll={false} gap={0}>
      <TopBar />
      <View style={styles.centerFill}>
        <EmptyState
          icon="mail"
          title="Check your inbox"
          body={`If ${email} has a DHAN account, we sent it a reset code. It works for 30 minutes. Can’t find it? Check your spam folder too.`}
        />
      </View>
      <View style={styles.gap10}>
        <Button
          label="Open email app"
          onPress={() => void Linking.openURL('mailto:').catch(() => undefined)}
        />
        <Button label="I have a code" kind="secondary" onPress={() => router.push('/reset-password')} />
        <Button label="Back to log in" kind="secondary" onPress={() => router.replace('/login')} />
        <View style={styles.center}>
          {secs > 0 ? (
            <Text variant="small" color="muted" style={styles.resend}>
              {`Didn’t get it? Resend in 0:${String(secs).padStart(2, '0')}`}
            </Text>
          ) : (
            <TextButton
              label="Resend code"
              size="sm"
              onPress={() => {
                setSecs(42);
                resend.mutate(email, {
                  onSuccess: () =>
                    showToast({ message: 'Asked for a new code. Check your inbox.', placement: 'bottom' }),
                  onError: (e) => showToast({ message: e.message, placement: 'bottom' }),
                });
              }}
            />
          )}
        </View>
      </View>
    </Screen>
  );
}

export function CreateFirstAccountScreen() {
  const router = useRouter();
  const accounts = useAccounts().data ?? [];
  const upsert = useUpsertAccount();
  const startSession = useSessionStore((s) => s.signIn);
  const [type, setType] = useState<AccountType>('bank');
  const [name, setName] = useState(demo('HDFC Bank', ''));
  const [balance, setBalance] = useState(demo('₹86,450', ''));
  const [error, setError] = useState<string | null>(null);
  const isCard = type === 'credit';

  const enter = () => {
    startSession();
    router.replace('/(tabs)');
  };
  const submit = () => {
    setError(null);
    // A card's balance is what you owe, below zero
    const value = rupeeValue(balance) * (isCard ? -1 : 1) || 0;
    if (!name.trim()) return setError('Give the account a name.');
    const existing = accounts.find((a) => a.name.toLowerCase() === name.trim().toLowerCase());
    upsert.mutate(
      existing
        ? { ...existing, type, subtitle: TYPE_SUBTITLE[type], balance: value }
        : {
            name,
            type,
            subtitle: TYPE_SUBTITLE[type],
            balance: value,
            includeInTotal: true,
          },
      { onSuccess: enter, onError: (e) => setError(e.message) },
    );
  };

  return (
    <Screen
      top="stack"
      gutter={layout.gutterAuth}
      gap={space[20]}
      bottom="footer"
      keyboard
      overlay={
        <StickyFooter>
          <Button label="Continue" onPress={submit} loading={upsert.isPending} disabled={!name.trim()} />
        </StickyFooter>
      }
    >
      <View style={styles.header}>
        <Logo size={32} radius={9} />
        <TextButton label="Skip for now" color="muted" onPress={enter} />
      </View>
      <View style={styles.gap10}>
        <Text variant="display" accessibilityRole="header">
          Add your first account
        </Text>
        <Text variant="bodyLg" color="muted">
          Where do you keep most of your money? Start with one, add the rest anytime.
        </Text>
      </View>
      <AccountTypeGrid value={type} onChange={setType} />
      <TextField label="Account name" value={name} onChangeText={setName} error={error} />
      <TextField
        label={isCard ? 'Amount you owe' : 'Current balance'}
        value={balance}
        onChangeText={(v) => setBalance(rupeeText(v))}
        keyboardType="decimal-pad"
        placeholder="₹0"
        hint={
          type === 'cash'
            ? 'Roughly what you have in hand.'
            : isCard
              ? 'Check your card app for what is due today.'
              : 'Check your bank app for today’s balance.'
        }
      />
    </Screen>
  );
}

// A browser window is far taller than the form: centre it rather than pin it to the top
const authCentered = Platform.OS === 'web' ? { justifyContent: 'center' as const } : undefined;

const styles = StyleSheet.create({
  heroTop: { gap: space[10], paddingTop: space[8] },
  forgot: { alignItems: 'flex-end', marginTop: -space[10] },
  or: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  orLine: { flex: 1, height: 1 },
  inline: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: space[6],
    flexWrap: 'wrap',
    paddingTop: space[4],
    paddingBottom: space[20],
  },
  gap10: { gap: space[10] },
  gap8: { gap: space[8] },
  meter: { flexDirection: 'row', gap: space[4] },
  meterBar: { flex: 1, height: 4, borderRadius: 2 },
  terms: { flexDirection: 'row', gap: space[12], alignItems: 'flex-start', minHeight: 44 },
  flex: { flex: 1 },
  centerFill: { flex: 1, justifyContent: 'center' },
  center: { alignItems: 'center' },
  resend: { paddingTop: space[6], minHeight: 44, textAlignVertical: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});

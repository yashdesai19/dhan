// Typing on Log in, as someone with a real account: nothing changes what was typed, Next moves on,
// an old complaint goes away, and nothing opens over the keyboard.
jest.mock('@/data/repositories', () => ({
  ...jest.requireActual<object>('@/data/repositories'),
  isApiMode: true,
}));

import type { ReactElement } from 'react';
import { Keyboard, TextInput } from 'react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { AppUpdateModal } from '@/components';
import { createQueryClient } from '@/data/queries';
import { authRepo } from '@/data/repositories';
import { LoginScreen, SignUpScreen } from '@/features/auth/Auth';
import { ThemeProvider } from '@/theme';
import { mockRouter } from '../jest.setup';

const open = (ui: ReactElement) =>
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ThemeProvider forceScheme="light">{ui}</ThemeProvider>
    </QueryClientProvider>,
  );
const box = (label: string) => screen.getByLabelText(label);
const type = (label: string, text: string) => fireEvent.changeText(box(label), text);
const logIn = () =>
  act(async () => {
    fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
  });

afterEach(() => {
  jest.restoreAllMocks();
  mockRouter.replace.mockClear();
});

describe('Log in: typing', () => {
  it('leaves the email and password exactly as typed', () => {
    open(<LoginScreen />);
    for (const label of ['Email', 'Password'])
      expect(box(label).props).toMatchObject({
        autoCorrect: false,
        autoCapitalize: 'none',
        spellCheck: false,
      });
  });

  it('does not let a shown password be corrected either', () => {
    open(<LoginScreen />);
    expect(box('Password').props.secureTextEntry).toBe(true);
    fireEvent.press(screen.getByRole('button', { name: 'Show password' }));
    expect(box('Password').props).toMatchObject({ secureTextEntry: false, autoCorrect: false });
    fireEvent.press(screen.getByRole('button', { name: 'Hide password' }));
    expect(box('Password').props.secureTextEntry).toBe(true);
  });

  it('moves from one box to the next, with the keyboard still up', () => {
    const focus = jest.spyOn(TextInput.prototype as unknown as { focus: () => void }, 'focus');
    open(<SignUpScreen />);
    for (const label of ['Full name', 'Email']) {
      expect(box(label).props).toMatchObject({ returnKeyType: 'next', submitBehavior: 'submit' });
      fireEvent(box(label), 'submitEditing');
    }
    expect(focus).toHaveBeenCalledTimes(2);
  });

  it('drops the complaint once the password is being typed again', async () => {
    jest.spyOn(authRepo, 'signIn').mockRejectedValue(new Error('4'));
    open(<LoginScreen />);
    type('Email', 'me@dhan.app');
    type('Password', 'wrong-one');
    await logIn();
    expect(await screen.findByText(/That password doesn’t match\. Try again/)).toBeTruthy();
    type('Password', 'w');
    expect(screen.queryByText(/That password doesn’t match/)).toBeNull();
    // Still true, whatever is typed
    expect(screen.getByText(/4 attempts left/)).toBeTruthy();
  });

  it('points out a space around a password that was refused', async () => {
    const signIn = jest.spyOn(authRepo, 'signIn').mockRejectedValue(new Error('4'));
    open(<LoginScreen />);
    type('Email', 'me@dhan.app');
    type('Password', 'right-one ');
    await logIn();
    expect(await screen.findByText(/starts or ends with a space/)).toBeTruthy();
    expect(signIn.mock.calls[0]).toContain('right-one ');
  });

  it('asks for what is missing without using up an attempt', async () => {
    const signIn = jest.spyOn(authRepo, 'signIn');
    open(<LoginScreen />);
    await logIn();
    expect(screen.getByText('Enter your email.')).toBeTruthy();
    type('Email', 'me@dhan.app');
    expect(screen.queryByText('Enter your email.')).toBeNull();
    await logIn();
    expect(screen.getByText('Enter your password.')).toBeTruthy();
    expect(signIn).not.toHaveBeenCalled();
  });

  it('sends one attempt however often Go is pressed', async () => {
    const signIn = jest.spyOn(authRepo, 'signIn').mockReturnValue(new Promise(() => {}));
    open(<LoginScreen />);
    type('Email', 'me@dhan.app');
    type('Password', 'right-one');
    await act(async () => void fireEvent(box('Password'), 'submitEditing'));
    await act(async () => void fireEvent(box('Password'), 'submitEditing'));
    expect(signIn).toHaveBeenCalledTimes(1);
  });
});

describe('The update popup', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const answer = (extra: object) => {
    globalThis.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ latest_version: '99.0.0', download_url: 'https://dhan.app/a.apk', ...extra }),
    })) as unknown as typeof fetch;
  };
  const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

  it('waits until the keyboard is closed', async () => {
    answer({});
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true);
    let closed: (() => void) | undefined;
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((_: string, f: () => void) => {
      closed = f;
      return { remove: jest.fn() };
    }) as unknown as typeof Keyboard.addListener);
    open(<AppUpdateModal />);
    await settle();
    expect(screen.queryByText(/99\.0\.0/)).toBeNull();
    act(() => closed?.());
    expect(screen.getAllByText(/99\.0\.0/).length).toBeGreaterThan(0);
  });

  it('does not wait when this version no longer works', async () => {
    answer({ force_update: true });
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true);
    open(<AppUpdateModal />);
    await settle();
    expect(screen.getAllByText(/99\.0\.0/).length).toBeGreaterThan(0);
  });
});

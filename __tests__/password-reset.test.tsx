// Forgot password as someone with a real account sees it: nothing pre-filled, a code by email,
// and a clear reason when it can't be sent.
jest.mock('@/data/repositories', () => ({
  ...jest.requireActual<object>('@/data/repositories'),
  isApiMode: true,
}));

import type { ReactElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createQueryClient } from '@/data/queries';
import { authRepo } from '@/data/repositories';
import { ForgotPasswordScreen, ForgotSentScreen } from '@/features/auth/Auth';
import { ResetPasswordScreen } from '@/features/auth/ResetPassword';
import { useToastStore } from '@/store/ui';
import { ThemeProvider } from '@/theme';
import { mockRouter } from '../jest.setup';

const route = jest.requireMock('expo-router') as { useLocalSearchParams: () => Record<string, string> };
const open = (ui: ReactElement, params: Record<string, string> = {}) => {
  route.useLocalSearchParams = () => params;
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ThemeProvider forceScheme="light">{ui}</ThemeProvider>
    </QueryClientProvider>,
  );
};
const press = (name: string) =>
  act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
  });
const REFUSED = 'We couldn’t send the code. Please try again in a few minutes.';

beforeEach(() => {
  jest.restoreAllMocks();
  mockRouter.push.mockClear();
  useToastStore.getState().hide();
});

describe('Forgot password', () => {
  it('starts with an empty email and asks for one', async () => {
    open(<ForgotPasswordScreen />);
    expect(screen.getByLabelText('Email').props.value).toBe('');
    await press('Send reset code');
    expect(await screen.findByText('Enter a valid email address.')).toBeTruthy();
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('sends the code to the email typed, without stray spaces', async () => {
    const ask = jest.spyOn(authRepo, 'requestReset');
    open(<ForgotPasswordScreen />);
    fireEvent.changeText(screen.getByLabelText('Email'), ' me@dhan.app ');
    await press('Send reset code');
    await waitFor(() =>
      expect(mockRouter.push).toHaveBeenCalledWith({
        pathname: '/forgot-password-sent',
        params: { email: 'me@dhan.app' },
      }),
    );
    expect(ask).toHaveBeenCalledWith('me@dhan.app');
  });

  it('stays and says why when the code could not be sent', async () => {
    jest.spyOn(authRepo, 'requestReset').mockRejectedValue(new Error(REFUSED));
    open(<ForgotPasswordScreen />);
    fireEvent.changeText(screen.getByLabelText('Email'), 'me@dhan.app');
    await press('Send reset code');
    expect(await screen.findByText(REFUSED)).toBeTruthy();
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('leads from the sent email to entering the code', async () => {
    open(<ForgotSentScreen />, { email: 'me@dhan.app' });
    expect(screen.getByText(/If me@dhan\.app has a DHAN account, we sent it a reset code/)).toBeTruthy();
    expect(screen.queryByText(/link/i)).toBeNull();
    await press('I have a code');
    expect(mockRouter.push).toHaveBeenCalledWith('/reset-password');
  });

  it('tells how asking for another code went', async () => {
    jest.useFakeTimers();
    try {
      const ask = jest.spyOn(authRepo, 'requestReset').mockRejectedValueOnce(new Error(REFUSED));
      open(<ForgotSentScreen />, { email: 'me@dhan.app' });
      for (let s = 0; s < 42; s += 1) act(() => void jest.advanceTimersByTime(1000));
      await press('Resend code');
      await act(async () => void jest.advanceTimersByTime(10));
      expect(ask).toHaveBeenCalledWith('me@dhan.app');
      expect(useToastStore.getState().current?.message).toBe(REFUSED);
    } finally {
      jest.useRealTimers();
    }
  });

  it('changes the password with the code', async () => {
    const confirm = jest.spyOn(authRepo, 'confirmReset');
    open(<ResetPasswordScreen />);
    fireEvent.changeText(screen.getByLabelText('Reset code'), 'K7PM4XQ29WTH');
    fireEvent.changeText(screen.getByLabelText('New password'), 'NewPassword123!');
    await press('Change password');
    expect(await screen.findByText(/Your password has been changed/)).toBeTruthy();
    expect(confirm).toHaveBeenCalledWith('K7PM4XQ29WTH', 'NewPassword123!');
  });
});

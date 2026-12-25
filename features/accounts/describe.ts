// How an account reads in a list: its icon and the line under its name.
import type { IconName } from '@/components';
import type { Account, AccountType } from '@/types/domain';
import { dayMonth } from '@/utils/dates';
import { inr } from '@/utils/format';

export const ACCOUNT_ICON: Record<AccountType, IconName> = {
  bank: 'bank',
  savings: 'coin',
  cash: 'cash',
  wallet: 'wallet',
  credit: 'card',
  custom: 'tag',
};

/** Said about an account that has no subtitle of its own. */
export const TYPE_SUBTITLE: Record<AccountType, string> = {
  bank: 'Savings',
  savings: 'Savings',
  cash: 'In hand',
  wallet: 'Wallet',
  credit: 'Credit card',
  custom: 'Custom',
};

export function accountSubtitle(a: Account): string {
  const join = (...xs: string[]) => xs.filter(Boolean).join(' · ');
  if (a.type === 'credit' && (a.dueDate || a.creditLimit)) {
    return join(
      a.dueDate ? `Due ${dayMonth(a.dueDate)}` : '',
      a.creditLimit ? `limit ${inr(a.creditLimit)}` : '',
    );
  }
  return join(a.subtitle || TYPE_SUBTITLE[a.type], a.last4 ? `ending ${a.last4}` : '');
}

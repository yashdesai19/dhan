// What the welcome pages show. Nobody is signed in there, so none of it may come from the server.
import type { TxView } from '@/utils/describe';
import type { BreakdownSlice } from '@/utils/summary';

export const ENTRIES: TxView[] = [
  {
    icon: 'food',
    tone: 'neutral',
    title: 'Swiggy',
    subtitle: 'Food · HDFC Bank',
    amount: '−₹450',
    amountColor: 'ink',
    a11y: 'Swiggy, expense, 450 rupees',
  },
  {
    icon: 'car',
    tone: 'neutral',
    title: 'Metro card',
    subtitle: 'Transport · Paytm Wallet',
    amount: '−₹200',
    amountColor: 'ink',
    a11y: 'Metro card, expense, 200 rupees',
  },
  {
    icon: 'income',
    tone: 'income',
    title: 'Salary',
    subtitle: 'Income · HDFC Bank',
    amount: '+₹35,000',
    amountColor: 'income',
    a11y: 'Salary, income, 35000 rupees',
  },
];

export const SPENDING: { total: number; slices: BreakdownSlice[] } = {
  total: 17100,
  slices: [
    { id: 'bills', label: 'Bills', amount: 6327, share: 37, token: 'chart1' },
    { id: 'food', label: 'Food', amount: 4200, share: 24.6, token: 'chart2' },
    { id: 'transport', label: 'Transport', amount: 2700, share: 15.8, token: 'chart3' },
    { id: 'shopping', label: 'Shopping', amount: 2100, share: 12.3, token: 'chart4' },
    { id: 'other', label: 'Other', amount: 1773, share: 10.3, token: 'chart5' },
  ],
};

export const BUDGET = { spent: 4200, limit: 6000, pct: 70, transportPct: 90 };
export const GOAL = { name: 'Kerala Trip', saved: 18000, target: 30000, pct: 60 };

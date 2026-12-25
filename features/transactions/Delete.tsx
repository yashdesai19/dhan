import { router, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';

import { Banner, ConfirmSheet, Sheet, useSheet } from '@/components';
import { useDeleteTransaction } from '@/data/queries';
import { undo } from '@/data/queries/actions';
import { useMoneyData, useToday } from '@/features/shared/hooks';
import { useReturnTo } from '@/features/shared/nav';
import { runUndo } from '@/features/shared/undo';
import { useToastStore } from '@/store/ui';
import { dayLabel, monthOf } from '@/utils/dates';
import { transactionTitle } from '@/utils/describe';
import { inr } from '@/utils/format';
import { categoryTotals } from '@/utils/summary';

function Body() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { today, month } = useToday();
  const money = useMoneyData('all');
  const del = useDeleteTransaction();
  const show = useToastStore((s) => s.show);
  const returnTo = useReturnTo();
  const qc = useQueryClient();
  const { close } = useSheet();
  const t = money.transactions.find((x) => x.id === id);
  if (!t) return null;
  const cat = money.categories.find((c) => c.id === t.categoryId);
  const kind = t.type === 'income' || t.type === 'transfer' ? t.type : 'expense';
  const after =
    t.type === 'expense' && t.categoryId && monthOf(t.date) === month
      ? (categoryTotals(money.transactions, month)[t.categoryId] ?? 0) - t.amount
      : null;
  const body =
    `${transactionTitle(t, money.accounts)} · ${inr(t.amount)} · ${dayLabel(t.date, today)}.` +
    (after !== null && cat ? ` Your ${cat.short} spending goes back to ${inr(after)} this month.` : '') +
    (t.type === 'transfer' ? ' Both balances go back to what they were before it.' : '');

  return (
    <ConfirmSheet
      icon="trash"
      title={`Delete this ${kind}?`}
      body={body}
      confirmLabel={`Delete ${kind}`}
      cancelLabel="Keep it"
      loading={del.isPending}
      onConfirm={() =>
        del.mutate(t.id, {
          onSuccess: (removed) => {
            close(() => {
              returnTo('/activity');
              show({
                message: `${{ expense: 'Expense', income: 'Income', transfer: 'Transfer' }[kind]} deleted`,
                actionLabel: 'Undo',
                onAction: () =>
                  runUndo(async () => {
                    const restored = await undo.deletedTransaction(qc, removed);
                    router.push(`/transactions/${restored.id}`);
                  }),
              });
            });
          },
        })
      }
    >
      {del.error ? (
        <Banner icon="alert" tone="error">
          {del.error.message}
        </Banner>
      ) : null}
    </ConfirmSheet>
  );
}

export function DeleteTransactionSheet() {
  return (
    <Sheet label="Delete confirmation">
      <Body />
    </Sheet>
  );
}

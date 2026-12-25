// Imperative actions used by toast Undo buttons. A toast outlives the screen that created it,
// so these call the repository and invalidate through the QueryClient instead of a hook.
import type { QueryClient } from '@tanstack/react-query';

import {
  accountsRepo,
  booksRepo,
  categoriesRepo,
  goalsRepo,
  recurringRepo,
  splitsRepo,
  transactionsRepo,
} from '@/data/repositories';
import type { ID, Transaction } from '@/types/domain';
import { refresh, refreshBook, refreshMoney } from './refresh';

export const undo = {
  /** Remove a just-saved expense, income or transfer, and what repeats it. */
  createdTransaction: async (qc: QueryClient, id: ID, recurringId?: ID) => {
    if (recurringId) {
      await recurringRepo.remove(recurringId);
      await refresh(qc, 'recurring');
    }
    const removed = await transactionsRepo.remove(id);
    await refreshMoney(qc, removed.date);
  },
  /** Put back a deleted transaction. The server records it again, so it comes back with a new id. */
  deletedTransaction: async (qc: QueryClient, t: Transaction): Promise<Transaction> => {
    const restored = await transactionsRepo.restore(t);
    await refreshMoney(qc, t.date);
    return restored;
  },
  groupExpense: async (qc: QueryClient, id: ID) => {
    await splitsRepo.removeExpense(id);
    await refresh(qc, 'groupExpenses', 'transactions', 'accounts');
  },
  settlement: async (qc: QueryClient, id: ID) => {
    await splitsRepo.undoSettlement(id);
    await refresh(qc, 'settlements');
  },
  archivedAccount: async (qc: QueryClient, id: ID) => {
    await accountsRepo.restore(id);
    await refresh(qc, 'accounts');
  },
  closedBook: async (qc: QueryClient, id: ID) => {
    await booksRepo.setClosed(id, false);
    await refreshBook(qc);
  },
  removedCategory: async (qc: QueryClient, id: ID) => {
    await categoriesRepo.setRemoved(id, false);
    await refresh(qc, 'categories');
  },
  goalContribution: async (qc: QueryClient, goalId: ID, contributionId: ID) => {
    await goalsRepo.removeContribution(goalId, contributionId);
    await refresh(qc, 'goals');
  },
};

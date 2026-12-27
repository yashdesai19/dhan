// Imperative actions used by toast Undo buttons. A toast outlives the screen that created it,
// so these call the repository and invalidate through the QueryClient instead of a hook.
import type { QueryClient } from '@tanstack/react-query';

import {
  accountsRepo,
  booksRepo,
  categoriesRepo,
  clientsRepo,
  goalsRepo,
  recurringRepo,
  splitsRepo,
  transactionsRepo,
} from '@/data/repositories';
import type { ClientBill, GroupExpense, ID, Transaction } from '@/types/domain';
import { refresh, refreshAccounts, refreshBook, refreshMoney, refreshSplits } from './refresh';

/** Undo can be tried again after it failed halfway: what is already gone needs no removing. */
const unlessGone = (e: unknown): undefined => {
  if ((e as { code?: string } | null)?.code !== 'not_found') throw e;
  return undefined;
};

export const undo = {
  /** Remove a just-saved expense, income or transfer, and what repeats it. */
  createdTransaction: async (qc: QueryClient, id: ID, recurringId?: ID) => {
    if (recurringId) {
      await recurringRepo.remove(recurringId).catch(unlessGone);
      await refresh(qc, 'recurring');
    }
    const removed = await transactionsRepo.remove(id).catch(unlessGone);
    await refreshMoney(qc, removed?.date);
  },
  /** Put back a deleted transaction. The server records it again, so it comes back with a new id. */
  deletedTransaction: async (qc: QueryClient, t: Transaction): Promise<Transaction> => {
    const restored = await transactionsRepo.restore(t);
    await refreshMoney(qc, t.date);
    return restored;
  },
  /** Remove a group expense, and put back the ordinary expense it took the place of, if any. */
  groupExpense: async (
    qc: QueryClient,
    e: GroupExpense,
    replaced?: Transaction,
  ): Promise<Transaction | undefined> => {
    await splitsRepo.removeExpense(e.id).catch(unlessGone);
    const back = replaced && (await transactionsRepo.restore(replaced));
    await refreshSplits(qc, e.date);
    return back;
  },
  settlement: async (qc: QueryClient, id: ID) => {
    await splitsRepo.undoSettlement(id).catch(unlessGone);
    await refresh(qc, 'settlements');
  },
  archivedAccount: async (qc: QueryClient, id: ID) => {
    await accountsRepo.restore(id);
    await refreshAccounts(qc);
  },
  closedBook: async (qc: QueryClient, id: ID) => {
    await booksRepo.setClosed(id, false);
    await refreshBook(qc);
  },
  removedCategory: async (qc: QueryClient, id: ID) => {
    await categoriesRepo.setRemoved(id, false);
    await refresh(qc, 'categories');
  },
  removedClient: async (qc: QueryClient, id: ID) => {
    await clientsRepo.setRemoved(id, false);
    await refresh(qc, 'clients');
  },
  removedBill: async (qc: QueryClient, clientId: ID, bill: ClientBill) => {
    await clientsRepo.addBill(clientId, bill);
    await refresh(qc, 'clients');
  },
  goalContribution: async (qc: QueryClient, goalId: ID, contributionId: ID) => {
    await goalsRepo.removeContribution(goalId, contributionId).catch(unlessGone);
    await refresh(qc, 'goals');
  },
};

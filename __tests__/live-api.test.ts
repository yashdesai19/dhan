/**
 * End-to-end check of the app's API layer against a running backend. Skipped unless
 * LIVE_API_URL is set:  LIVE_API_URL=https://dhan-api-jqfp.onrender.com npx jest live-api
 */
const LIVE = process.env.LIVE_API_URL;
const run = LIVE ? describe : describe.skip;

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: async (k: string) => store.get(k) ?? null,
    setItemAsync: async (k: string, v: string) => void store.set(k, v),
    deleteItemAsync: async (k: string) => void store.delete(k),
  };
});

run('live API: a new user from sign-up to transactions', () => {
  jest.setTimeout(180_000);
  let repos: typeof import('@/data/api/repositories');

  beforeAll(() => {
    // Name the failing request: the app's errors only carry a user-facing message
    // The React Native test setup replaces fetch with a stub; this suite needs the real network
    const realFetch = jest.requireActual('node-fetch') as unknown as typeof fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const t0 = Date.now();
      const res = await realFetch(url, init);
      if (process.env.LIVE_API_TIMING) process.stderr.write(`TIME ${Date.now() - t0}ms ${init?.method ?? 'GET'} ${url.replace(LIVE!, '')}
`);
      if (!res.ok) {
        const body = await res.clone().text();
        process.stderr.write(`${init?.method ?? 'GET'} ${url} -> ${res.status} ${body.slice(0, 300)} | sent ${init?.body ?? ''}
`);
      }
      return res;
    }) as typeof fetch;
    process.env.EXPO_PUBLIC_DHAN_API_URL = LIVE;
    jest.resetModules();
    repos = require('@/data/api/repositories');
  });

  it('signs up and can read every screen', async () => {
    await repos.authRepo.signUp('Audit Test', `audit${Date.now()}@example.com`, 'AuditPass123!');
    const r = repos.readRepo;
    for (const [name, read] of Object.entries(r)) {
      try {
        await (read as () => Promise<unknown>)();
      } catch (e) {
        throw new Error(`readRepo.${name} failed: ${String(e)}`);
      }
    }
    expect((await r.categories()).length).toBeGreaterThan(0);
  });

  it('adds an expense and an income right after sign-up', async () => {
    const categories = await repos.readRepo.categories();
    const expenseCat = categories.find((c) => c.kind === 'expense')!;
    const incomeCat = categories.find((c) => c.kind === 'income')!;
    const accounts = await repos.readRepo.accounts();
    const accountId = accounts[0]?.id ?? '';

    const expense = await repos.transactionsRepo.addExpense({ amount: 120, categoryId: expenseCat.id, accountId });
    const income = await repos.transactionsRepo.addIncome({ amount: 500, categoryId: incomeCat.id, accountId });
    expect(expense.type).toBe('expense');
    expect(income.type).toBe('income');

    const ids = (await repos.readRepo.transactions()).map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining([expense.id, income.id]));
  });

  it('creates a second account and transfers between them', async () => {
    const bank = await repos.accountsRepo.upsert({
      name: 'Bank',
      type: 'bank',
      balance: 0,
    } as Parameters<typeof repos.accountsRepo.upsert>[0]);
    const [from] = (await repos.readRepo.accounts()).filter((a) => a.id !== bank.id);
    const t = await repos.transactionsRepo.addTransfer({ amount: 50, fromId: from!.id, toId: bank.id });
    expect(t.type).toBe('transfer');
  });

  it('bills a client of a business and records what they pay', async () => {
    const { booksRepo, clientsRepo, readRepo, transactionsRepo } = repos;
    const book = await booksRepo.create('Studio');
    const till = (await readRepo.accounts()).find((a) => a.bookId === book.id)!;
    const categoryId = (await readRepo.categories()).find((c) => c.bookId === book.id && c.kind === 'income')!.id;
    const acme = await clientsRepo.create({ name: 'Acme', bookId: book.id });
    const now = async () => (await readRepo.clients()).find((c) => c.id === acme.id)!;
    expect(await now()).toEqual({ id: acme.id, name: 'Acme', bookId: book.id, bills: [], received: 0 });

    const site = await clientsRepo.addBill(acme.id, { title: 'Site', amount: 900.5, date: '2026-11-01' });
    const app = await clientsRepo.addBill(acme.id, { title: 'App', amount: 100, date: '2026-10-01' });
    await clientsRepo.updateBill(acme.id, app.id, { title: 'App', amount: 150, date: '2026-10-02' });
    expect((await now()).bills).toEqual([{ id: app.id, title: 'App', amount: 150, date: '2026-10-02' }, site]);
    await clientsRepo.removeBill(acme.id, app.id);

    const pay = { amount: 400, categoryId, accountId: till.id, clientId: acme.id, title: 'Acme' };
    const paid = await transactionsRepo.addIncome(pay);
    expect(paid).toMatchObject({ clientId: acme.id, title: 'Acme' });
    expect(await now()).toMatchObject({ received: 400, bills: [site] });

    // Changed, deleted and put back, it stays the client's
    await transactionsRepo.update(paid.id, { amount: 300 });
    const back = await transactionsRepo.restore(await transactionsRepo.remove(paid.id));
    expect(back).toMatchObject({ clientId: acme.id, amount: 300 });
    await clientsRepo.update(acme.id, { name: 'Acme Ltd', bookId: book.id });
    expect((await readRepo.transactions()).find((t) => t.id === back.id)?.title).toBe('Acme Ltd');
    await transactionsRepo.update(back.id, { clientId: undefined });
    expect((await now()).received).toBe(0);

    expect((await clientsRepo.setRemoved(acme.id, true)).removed).toBe(true);
    const again = clientsRepo.create({ name: 'acme ltd', bookId: book.id });
    await expect(again).resolves.toMatchObject({ name: 'acme ltd' });
    await expect(clientsRepo.setRemoved(acme.id, false)).rejects.toMatchObject({
      message: "You already have a client named 'Acme Ltd'.",
    });
  });
});

// The FastAPI client and mappers, with fetch and the secure store replaced by fakes.
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockStore.delete(k)),
}));

import { ApiError, api, setSessionExpiredHandler } from '@/data/api/client';
import {
  localParts,
  nextDueDate,
  toAccount,
  toCategory,
  toGroupExpense,
  toInstant,
  toSettlement,
  toTransaction,
  type WireAccount,
} from '@/data/api/mappers';
import {
  accountsRepo,
  authRepo,
  booksRepo,
  categoriesRepo,
  readRepo,
  recurringRepo,
  transactionsRepo,
} from '@/data/api/repositories';
import { tokens } from '@/data/api/tokens';

type Reply = { status: number; body?: unknown };
const json = (status: number, body?: unknown): Reply => ({ status, body });

function respond(r: Reply): Response {
  const textBody = r.body === undefined ? '' : typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
  return {
    ok: r.status >= 200 && r.status < 300,
    status: r.status,
    text: async () => textBody,
    json: async () => {
      if (r.body === undefined) throw new Error('no body');
      return r.body;
    },
  } as Response;
}

let calls: { url: string; init: RequestInit }[] = [];
function serve(handler: (url: string, init: RequestInit) => Reply | Promise<Reply>) {
  calls = [];
  globalThis.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return respond(await handler(String(url), init ?? {}));
  }) as typeof fetch;
}
const authHeader = (i: number) => (calls[i]!.init.headers as Record<string, string>).Authorization;

beforeEach(async () => {
  await tokens.clear();
  await tokens.save('access-1', 'refresh-1');
  setSessionExpiredHandler(null);
});

describe('API client', () => {
  it('sends the access token', async () => {
    serve(() => json(200, { ok: true }));
    await api.get('/accounts');
    expect(authHeader(0)).toBe('Bearer access-1');
  });

  it('renews an expired access token once and retries the request', async () => {
    serve((url, init) => {
      if (url.endsWith('/auth/refresh'))
        return json(200, { access_token: 'access-2', refresh_token: 'refresh-2' });
      const auth = (init.headers as Record<string, string>).Authorization;
      return auth === 'Bearer access-2' ? json(200, ['ok']) : json(401, { detail: 'expired' });
    });
    await expect(api.get('/accounts')).resolves.toEqual(['ok']);
    expect(calls.map((c) => c.url.replace(/^.*?(\/[a-z])/, '$1'))).toEqual([
      '/accounts',
      '/auth/refresh',
      '/accounts',
    ]);
    expect(await tokens.refresh()).toBe('refresh-2'); // the rotated token replaces the used one
  });

  it('shares one refresh between requests that expire together', async () => {
    let refreshes = 0;
    serve(async (url, init) => {
      if (url.endsWith('/auth/refresh')) {
        refreshes += 1;
        await new Promise((r) => setTimeout(r, 10));
        return json(200, { access_token: 'access-2', refresh_token: 'refresh-2' });
      }
      const auth = (init.headers as Record<string, string>).Authorization;
      return auth === 'Bearer access-2' ? json(200, []) : json(401, {});
    });
    await Promise.all([api.get('/a'), api.get('/b'), api.get('/c')]);
    expect(refreshes).toBe(1);
  });

  it('ends the session when it cannot be renewed', async () => {
    const expired = jest.fn();
    setSessionExpiredHandler(expired);
    serve((url) => (url.endsWith('/auth/refresh') ? json(401, { detail: 'revoked' }) : json(401, {})));
    await expect(api.get('/accounts')).rejects.toMatchObject({ code: 'unauthorized' });
    expect(expired).toHaveBeenCalledTimes(1);
    expect(await tokens.access()).toBeNull();
    expect(await tokens.refresh()).toBeNull();
  });

  it('keeps the session when the server fails during renewal', async () => {
    const expired = jest.fn();
    setSessionExpiredHandler(expired);
    serve((url) => (url.endsWith('/auth/refresh') ? json(500, { detail: 'db down' }) : json(401, {})));
    await expect(api.get('/accounts')).rejects.toMatchObject({ code: 'failed' });
    expect(expired).not.toHaveBeenCalled();
    expect(await tokens.refresh()).toBe('refresh-1'); // still signed in once the server recovers
  });

  it('signs a disabled account out', async () => {
    const expired = jest.fn();
    setSessionExpiredHandler(expired);
    serve(() => json(403, { detail: 'Account is disabled or inactive.' }));
    await expect(api.get('/auth/me')).rejects.toBeInstanceOf(ApiError);
    expect(expired).toHaveBeenCalled();
  });

  it('reports no network as offline', async () => {
    globalThis.fetch = jest.fn(async () => {
      throw new TypeError('Network request failed');
    }) as typeof fetch;
    await expect(api.get('/accounts')).rejects.toMatchObject({ code: 'offline' });
  });

  it('turns API errors into sentences without leaking internals', async () => {
    serve(() => json(400, { detail: "An active account named 'Cash' already exists." }));
    await expect(api.post('/accounts', {})).rejects.toThrow("An active account named 'Cash' already exists.");

    serve(() => json(422, { detail: [{ loc: ['body', 'amount'], msg: 'Input should be greater than 0' }] }));
    await expect(api.post('/transactions', {})).rejects.toThrow('Input should be greater than 0 (amount)');

    serve(() => json(500, { detail: 'psycopg OperationalError at db:5432' }));
    const err = (await api.get('/accounts').catch((e: unknown) => e)) as ApiError;
    expect(err.message).toBe('Something went wrong on our side. Please try again.');
    expect(err.code).toBe('failed');

    // What isn't available right now is said as the server put it; a bare 503 has no sentence
    serve(() => json(503, { detail: 'We can’t send reset codes right now. Please try again later.' }));
    await expect(authRepo.requestReset('me@dhan.app')).rejects.toThrow(
      'We can’t send reset codes right now.',
    );
    serve(() => json(503));
    await expect(authRepo.requestReset('me@dhan.app')).rejects.toThrow('Something went wrong on our side.');

    serve(() => json(429, { detail: 'Too many attempts. Please wait and try again.' }));
    await expect(api.get('/accounts')).rejects.toMatchObject({ code: 'limited' });
  });

  it('resets a password without a session', async () => {
    serve(() => json(200, { message: 'ok' }));
    await expect(authRepo.requestReset('me')).rejects.toThrow('Enter a valid email address.');
    expect(calls).toHaveLength(0);

    await authRepo.requestReset(' me@dhan.app ');
    await authRepo.confirmReset(' K7PM4XQ29WTH ', 'NewPassword123!');
    expect(calls.map((c) => [c.url.replace(/^.*(?=\/auth)/, ''), JSON.parse(c.init.body as string)])).toEqual(
      [
        ['/auth/forgot-password', { email: 'me@dhan.app' }],
        ['/auth/reset-password', { token: 'K7PM4XQ29WTH', new_password: 'NewPassword123!' }],
      ],
    );
    expect(authHeader(0)).toBeUndefined();
  });

  it('logs in without sending an old token', async () => {
    serve(() => json(200, {}));
    await api.post('/auth/login', { email: 'a@b.com', password: 'x' }, { auth: false });
    expect(authHeader(0)).toBeUndefined();
  });
});

describe('API mappers', () => {
  it('reads stored instants in India time', () => {
    expect(localParts('2026-09-30T18:30:00Z')).toEqual({ date: '2026-10-01', time: '00:00' });
    expect(localParts('2026-09-30T18:29:00Z')).toEqual({ date: '2026-09-30', time: '23:59' });
    expect(toInstant('2026-09-30', '23:30')).toBe('2026-09-30T23:30:00+05:30');
  });

  it('puts card bill days on the next matching date', () => {
    expect(nextDueDate(12, '2026-10-04')).toBe('2026-10-12');
    expect(nextDueDate(2, '2026-10-04')).toBe('2026-11-02');
    expect(nextDueDate(31, '2026-11-05')).toBe('2026-11-30');
    expect(nextDueDate(5, '2026-12-20')).toBe('2027-01-05');
  });

  it('maps accounts and their types', () => {
    const wire: WireAccount = {
      id: 'a1',
      name: 'ICICI',
      type: 'credit_card',
      balance: '-5000.00',
      credit_limit: '100000.00',
      due_date: 12,
      archived: false,
      include_in_total: true,
      institution_name: 'Credit card',
      account_number_mask: '7710',
    };
    expect(toAccount(wire, '2026-10-04')).toEqual({
      id: 'a1',
      name: 'ICICI',
      type: 'credit',
      subtitle: 'Credit card',
      last4: '7710',
      balance: -5000,
      creditLimit: 100000,
      dueDate: '2026-10-12',
      dueDay: 12,
      includeInTotal: true,
      archived: false,
    });
  });

  it('shows the signed-in user as "me" in splits', () => {
    const e = toGroupExpense(
      {
        id: 'e1',
        group_id: 'g1',
        title: 'Villa',
        amount: '1200.00',
        paid_by_id: 'uuid-me',
        split_type: 'exact',
        shares: { 'uuid-me': '600.00', 'uuid-aman': '600.00' },
        date: '2026-09-27T06:30:00Z',
      },
      'uuid-me',
    );
    expect(e.paidBy).toBe('me');
    expect(e.shares).toEqual({ me: 600, 'uuid-aman': 600 });
    const s = toSettlement(
      {
        id: 's1',
        payer_id: 'uuid-aman',
        payee_id: 'uuid-me',
        amount: '200',
        method: 'cash',
        created_at: '2026-10-01T05:00:00Z',
      },
      'uuid-me',
    );
    expect([s.fromId, s.toId, s.amount]).toEqual(['uuid-aman', 'me', 200]);
  });

  it('keeps the app’s category styling for its standard categories', () => {
    const food = toCategory({
      id: 'c1',
      user_id: 'u',
      name: 'Fun and subscriptions',
      category_type: 'expense',
      icon: 'not-an-icon',
      is_default: false,
      is_active: true,
    });
    expect([food.short, food.icon, food.kind]).toEqual(['Fun', 'film', 'expense']);
    const tx = toTransaction(
      {
        id: 't1',
        account_id: 'a1',
        destination_account_id: null,
        category_id: 'c1',
        amount: '450.00',
        type: 'expense',
        description: '',
        transaction_date: '2026-09-30T07:50:00Z',
        notes: '',
        status: 'completed',
      },
      new Map([['c1', food]]),
    );
    expect([tx.title, tx.date, tx.time, tx.amount]).toEqual(['Fun', '2026-09-30', '13:20', 450]);
  });
});

describe('API repositories: books, categories and changing entries', () => {
  const category = (id: string, name: string, p: object = {}) => ({
    id,
    user_id: 'u',
    book_id: null,
    name,
    category_type: 'expense',
    icon: 'tag',
    is_default: false,
    is_active: true,
    ...p,
  });
  const account = (id: string, p: object = {}): WireAccount => ({
    id,
    name: id,
    type: 'cash',
    balance: '0.00',
    credit_limit: null,
    due_date: null,
    archived: false,
    include_in_total: true,
    ...p,
  });
  const transaction = (p: object = {}) => ({
    id: 't1',
    account_id: 'till',
    destination_account_id: null,
    category_id: null,
    amount: '100.00',
    type: 'expense',
    description: 'Expense',
    transaction_date: '2026-09-30T07:50:00Z',
    notes: '',
    status: 'completed',
    ...p,
  });
  const accounts = [account('till', { book_id: 'shop' }), account('cash')];
  const categories = [
    category('packing', 'Packing', { book_id: 'shop' }),
    category('tea', 'Tea', { book_id: 'shop', is_active: false }),
    category('food', 'Food'),
  ];

  /** A server with that data, which answers a write with the row it was sent. */
  function serveBooks(rows: unknown[] = categories) {
    serve((url, init) => {
      const path = url.replace(/^.*?(?=\/[a-z])/, '');
      if (init.method === 'GET') {
        if (path.startsWith('/accounts')) return json(200, accounts);
        if (path === '/categories') return json(200, rows);
        return json(200, transaction());
      }
      const sent = JSON.parse(String(init.body ?? '{}')) as object;
      if (path.startsWith('/transactions')) return json(200, transaction(sent));
      if (path.startsWith('/categories')) return json(200, category('new', 'New', sent));
      if (path.startsWith('/books')) return json(200, { id: 'shop', name: 'Shop', ...sent });
      return json(200, account('till', sent));
    });
  }
  /** What was written: "METHOD /path" and the body. */
  const written = () =>
    calls
      .filter((c) => c.init.method !== 'GET')
      .map((c) => [
        `${c.init.method} ${c.url.replace(/^.*?(?=\/[a-z])/, '')}`,
        JSON.parse(String(c.init.body ?? 'null')) as Record<string, unknown>,
      ]);

  it('knows which book a category is in and that a removed one is gone from it', async () => {
    serveBooks();
    const read = await readRepo.categories();
    expect(read.map((c) => [c.id, c.bookId, !!c.removed])).toEqual([
      ['packing', 'shop', false],
      ['tea', 'shop', true],
      ['food', undefined, false],
    ]);
  });

  it('does not offer a shared category again once the user has their own', async () => {
    const shared = { user_id: null, is_default: true };
    serveBooks([...categories, category('s1', 'Food', shared), category('s2', 'Transport', shared)]);
    const offered = (await readRepo.categories()).filter((c) => !c.removed);
    expect(offered.map((c) => c.id)).toEqual(['packing', 'food']);
    serveBooks([category('s1', 'Food', shared)]);
    expect((await readRepo.categories()).filter((c) => !c.removed).map((c) => c.id)).toEqual(['s1']);
  });

  it('always says which book a new category is for', async () => {
    serveBooks();
    await categoriesRepo.create({ name: ' Packing tape ', kind: 'expense', icon: 'bag', bookId: 'shop' });
    await categoriesRepo.create({ name: 'Chai', kind: 'expense', icon: 'food', bookId: 'personal' });
    expect(written()).toEqual([
      ['POST /categories', { name: 'Packing tape', category_type: 'expense', icon: 'bag', book_id: 'shop' }],
      ['POST /categories', { name: 'Chai', category_type: 'expense', icon: 'food', book_id: null }],
    ]);
  });

  it('renames, closes and reopens a book, and reads closed ones too', async () => {
    serveBooks();
    await booksRepo.rename('shop', ' Sharma Traders ');
    const closed = await booksRepo.setClosed('shop', true);
    await booksRepo.setClosed('shop', false);
    expect(closed.closed).toBe(true);
    expect(written()).toEqual([
      ['PATCH /books/shop', { name: 'Sharma Traders' }],
      ['PATCH /books/shop', { archived: true }],
      ['PATCH /books/shop', { archived: false }],
    ]);
    serve(() => json(200, []));
    await readRepo.books();
    expect(calls[0]!.url).toContain('/books?include_archived=true');
  });

  it('sends an account’s balance only when it was changed', async () => {
    serveBooks();
    const card = {
      id: 'till',
      name: 'Card',
      type: 'credit' as const,
      subtitle: 'Credit card',
      creditLimit: 50000,
      dueDay: 12,
      includeInTotal: true,
    };
    await accountsRepo.upsert(card);
    await accountsRepo.upsert({ ...card, creditLimit: undefined, dueDay: undefined, balance: -120.5 });
    const [first, second] = written().map(([, body]) => body as Record<string, unknown>);
    expect(first).not.toHaveProperty('balance');
    expect(first).toMatchObject({ credit_limit: '50000', due_date: 12, book_id: null });
    expect(second).toMatchObject({ balance: '-120.5', credit_limit: null, due_date: null });
  });

  it('saves an entry on the day it was for, in the book of its account', async () => {
    serveBooks();
    await transactionsRepo.addExpense({
      amount: 99.5,
      accountId: 'till',
      categoryId: 'packing',
      date: '2026-07-04',
    });
    const [, body] = written()[0]!;
    expect(body).toMatchObject({
      account_id: 'till',
      category_id: 'packing',
      amount: '99.5',
      description: 'Packing',
    });
    expect(String((body as Record<string, unknown>).transaction_date)).toMatch(/^2026-07-04T/);
  });

  it('saves an entry even if the phone still had a category the server does not', async () => {
    serveBooks();
    await transactionsRepo.addIncome({ amount: 10, accountId: 'till', categoryId: 'from-an-old-copy' });
    expect(written()[0]![1]).toMatchObject({ category_id: null, description: 'Income' });
  });

  it('changes only what was edited, and can move an entry to another type, account and day', async () => {
    serveBooks();
    await transactionsRepo.update('t1', { amount: 40 });
    await transactionsRepo.update('t1', { type: 'income', accountId: 'cash', categoryId: undefined });
    await transactionsRepo.update('t1', { toAccountId: 'cash', date: '2026-08-01', note: undefined });
    expect(written()).toEqual([
      ['PATCH /transactions/t1', { amount: '40' }],
      ['PATCH /transactions/t1', { type: 'income', account_id: 'cash', category_id: null }],
      [
        'PATCH /transactions/t1',
        // Its own time of day stays
        { destination_account_id: 'cash', transaction_date: '2026-08-01T13:20:00+05:30', notes: '' },
      ],
    ]);
  });

  it('sets an entry to repeat, and asks for due ones until none is left', async () => {
    const runs = [2, 1, 0];
    const sent: [string, unknown][] = [];
    serve((url, init) => {
      sent.push([url.replace(/^.*?(?=\/[a-z])/, ''), init.body ? JSON.parse(String(init.body)) : null]);
      return json(200, url.includes('process-due') ? { executed_count: runs.shift() } : { id: 'r1' });
    });
    await recurringRepo.create({
      name: 'Rent',
      kind: 'bill',
      amount: 9000.5,
      accountId: 'till',
      categoryId: 'packing',
      nextDate: '2027-02-28',
      day: 31,
      auto: true,
    });
    expect(sent[0]![1]).toMatchObject({
      amount: '9000.5',
      category_id: 'packing',
      next_due_date: '2027-02-28',
      anchor_day: 31,
      auto_pay: true,
    });
    expect(await recurringRepo.bookDue()).toBe(3);
    expect(sent).toHaveLength(4);
  });
});

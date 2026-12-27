// Saving through the API when the connection or the session gives out, with fetch and the secure store replaced by fakes.
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockStore.delete(k)),
}));

import { setSessionExpiredHandler } from '@/data/api/client';
import { authRepo, clientsRepo, transactionsRepo } from '@/data/api/repositories';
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
const bodyOf = (i: { init: RequestInit }) => JSON.parse(String(i.init.body)) as Record<string, string>;
const saves = () =>
  calls.filter((c) => c.init.method === 'POST' && c.url.endsWith('/transactions')).map(bodyOf);
const account = {
  id: 'a1',
  name: 'Cash',
  type: 'cash',
  balance: '100.00',
  currency: 'INR',
  archived: false,
  include_in_total: true,
};
const saved = (b: Record<string, string>) => ({ ...b, status: 'completed', notes: '' });

beforeEach(async () => {
  await tokens.clear();
  await tokens.save('access-1', 'refresh-1');
});

describe('an entry whose answer never came', () => {
  const entry = { amount: 50, accountId: 'a1', categoryId: 'c1' };
  let answer: 'none' | 'refuse' | 'ok';
  beforeEach(() =>
    serve((url, init) => {
      if (url.includes('/accounts')) return json(200, [account]);
      if (url.includes('/categories')) return json(200, []);
      if (answer === 'none') throw new TypeError('Network request failed');
      if (answer === 'refuse') return json(400, { detail: 'No.' });
      return json(201, saved(bodyOf({ init })));
    }),
  );

  it('is sent again under the same id, and a new one gets its own', async () => {
    answer = 'none';
    await expect(transactionsRepo.addExpense(entry)).rejects.toMatchObject({ code: 'offline' });
    answer = 'ok';
    await transactionsRepo.addExpense(entry);
    await transactionsRepo.addExpense(entry);
    const [first, again, next] = saves().map((b) => b.id);
    expect(again).toBe(first);
    expect(next).not.toBe(first);
  });

  it('gets a new id after the server refused it', async () => {
    answer = 'refuse';
    await expect(transactionsRepo.addExpense(entry)).rejects.toMatchObject({ code: 'invalid' });
    answer = 'ok';
    await transactionsRepo.addExpense(entry);
    const [first, second] = saves().map((b) => b.id);
    expect(second).not.toBe(first);
  });
});

describe('a client', () => {
  const sent = (path: string) => calls.filter((c) => c.url.endsWith(path)).map(bodyOf);

  it('isn’t billed twice when the answer to the first try never came', async () => {
    let online = false;
    serve((_, init) => {
      if (!online) throw new TypeError('Network request failed');
      return json(201, bodyOf({ init }));
    });
    const bill = { title: ' Site ', amount: 900.5, date: '2026-09-01' };
    await expect(clientsRepo.addBill('k1', bill)).rejects.toMatchObject({ code: 'offline' });
    online = true;
    await clientsRepo.addBill('k1', bill);
    const [first, again] = sent('/clients/k1/bills');
    expect(first).toEqual({ id: again!.id, title: 'Site', amount: '900.5', bill_date: '2026-09-01' });
    expect(again).toEqual(first);
  });

  it('is on their payment, and still is when it is deleted and put back', async () => {
    const wire = { id: 't1', account_id: 'a1', category_id: null, client_id: 'k1', amount: '50.00' };
    const payment = { ...wire, type: 'income', description: 'Acme', transaction_date: '2026-09-01T10:00:00Z' };
    serve((url, init) => {
      if (url.includes('/accounts')) return json(200, [account]);
      if (url.includes('/categories')) return json(200, []);
      if (init.method === 'DELETE') return json(204);
      return json(200, { ...payment, status: 'completed', notes: '' });
    });
    await transactionsRepo.addIncome({ amount: 50, accountId: 'a1', categoryId: 'c1', clientId: 'k1' });
    await transactionsRepo.restore(await transactionsRepo.remove('t1'));
    expect(saves().map((b) => b.client_id)).toEqual(['k1', 'k1']);
  });

  it('changes on an entry only when it is asked to', async () => {
    serve((url, init) =>
      url.includes('/categories')
        ? json(200, [])
        : json(200, { ...saved(init.body ? bodyOf({ init }) : {}), transaction_date: '2026-09-01T10:00:00Z' }),
    );
    await transactionsRepo.update('t1', { amount: 5 });
    await transactionsRepo.update('t1', { clientId: undefined });
    const patches = calls.filter((c) => c.init.method === 'PATCH').map(bodyOf);
    expect(patches).toEqual([{ amount: '5' }, { client_id: null }]);
  });
});

it('signs out on the phone at once, even with no connection', async () => {
  serve(() => {
    throw new TypeError('Network request failed');
  });
  await authRepo.signOut();
  expect(await tokens.access()).toBeNull();
  expect(await tokens.refresh()).toBeNull();
});

it('a refresh that comes in after signing out doesn’t sign in again', async () => {
  let release = () => {};
  const asked = new Promise<void>((started) => {
    serve(async (url) => {
      if (!url.endsWith('/auth/refresh')) return json(401, { detail: 'expired' });
      started();
      await new Promise<void>((r) => (release = r));
      return json(200, { access_token: 'late', refresh_token: 'late' });
    });
  });
  const work = transactionsRepo.addExpense({ amount: 5, accountId: 'a1', categoryId: 'c1' });
  const failed = expect(work).rejects.toMatchObject({ code: 'unauthorized' });
  await asked;
  await tokens.clear();
  release();
  await failed;
  expect(await tokens.access()).toBeNull();
});

it('counts the wrong passwords for one email at a time', async () => {
  authRepo.resetAttempts();
  setSessionExpiredHandler(null);
  serve(() => json(401, { detail: 'Wrong' }));
  const left = (email: string) => authRepo.signIn(email, 'x').catch((e: Error) => Number(e.message));
  const first = (await left('a@example.com')) as number;
  expect(await left('a@example.com')).toBe(first - 1);
  expect(await left('b@example.com')).toBe(first);
});

// Saving through the API when the connection or the session gives out, with fetch and the secure store replaced by fakes.
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockStore.delete(k)),
}));

import { setSessionExpiredHandler } from '@/data/api/client';
import { authRepo, transactionsRepo } from '@/data/api/repositories';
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

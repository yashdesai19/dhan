// Clients: what each was billed, has paid and still owes. Also runs without React Native.
import { booksRepo, clientsRepo, readRepo, resetMockData, transactionsRepo } from '@/data/repositories';
import { mockConfig } from '@/mock/config';
import { db } from '@/mock/db';
import type { Client, ClientBill } from '@/types/domain';
import { PERSONAL_BOOK_ID } from '@/utils/categories';
import { clientRows, clientStatus, owedByClients, reminderText, statusLine } from '@/utils/clients';

const failure = (p: Promise<unknown>) =>
  p.then(
    () => 'no error',
    (e: Error) => e.message,
  );
const TODAY = '2026-09-30';
let nextId = 0;
const bill = (title: string, amount: number, date: string): ClientBill => ({
  id: `b${(nextId += 1)}`,
  title,
  amount,
  date,
});
const client = (name: string, received: number, ...bills: ClientBill[]): Client => ({
  id: name,
  name,
  bills,
  received,
});
const now = async (id: string) => (await readRepo.clients()).find((c) => c.id === id)!;

beforeEach(() => {
  mockConfig.latency = [0, 0];
  mockConfig.failNext = false;
  resetMockData();
});

describe('what a client still owes', () => {
  it('is what they were billed less what they paid, oldest bill first', () => {
    const c = client('Acme', 60000, bill('App', 20000.5, '2026-09-05'), bill('Website', 50000, '2026-08-01'));
    const s = clientStatus(c);
    expect([s.billed, s.received, s.pending]).toEqual([70000.5, 60000, 10000.5]);
    expect(s.bills.map((b) => [b.bill.title, b.left])).toEqual([
      ['Website', 0],
      ['App', 10000.5],
    ]);
    expect(s.since).toBe('2026-09-05');
    expect(statusLine(s, TODAY)).toBe('Since 5 Sep');
  });

  it('adds up to the paisa', () => {
    const c = client('Acme', 0.3, bill('A', 0.1, '2026-09-01'), bill('B', 0.2, '2026-09-02'));
    expect(clientStatus(c).pending).toBe(0);
    expect(clientStatus(c).bills.map((b) => b.left)).toEqual([0, 0]);
    expect(statusLine(clientStatus(c), TODAY)).toBe('All paid');
  });

  it('knows a client who paid ahead, one with no bills, and a bill from another year', () => {
    const line = (c: Client) => statusLine(clientStatus(c), TODAY);
    const ahead = client('Zen', 500, bill('Logo', 300, '2026-09-01'));
    expect(clientStatus(ahead).pending).toBe(-200);
    expect(line(ahead)).toBe('Paid ahead');
    expect(line(client('New', 0))).toBe('No bills yet');
    expect(line(client('Old', 0, bill('Site', 100, '2025-12-31')))).toBe('Since 31 Dec 2025');
  });

  it('adds up over all clients without letting one’s advance pay for another', () => {
    const ahead = client('Zen', 500);
    const small = client('Bright', 0, bill('Logo', 300, '2026-09-01'));
    const large = client('Acme', 100, bill('Site', 1000, '2026-09-01'));
    const paid = client('Dev', 50, bill('Fix', 50, '2026-09-01'));
    expect(owedByClients([ahead, small, large, paid])).toBe(1200);
    expect(clientRows([ahead, small, paid, large]).map((r) => r.client.name)).toEqual([
      'Acme',
      'Bright',
      'Dev',
      'Zen',
    ]);
  });

  it('is asked for bill by bill, leaving out what is paid', () => {
    const c = client(
      'Acme',
      55000,
      bill('Website', 50000, '2026-08-01'),
      bill('App', 20000.5, '2026-09-05'),
      bill('Hosting', 1200, '2026-09-10'),
    );
    expect(reminderText(c)).toBe(
      [
        'Hi Acme, a quick reminder that ₹16,200.50 is pending:',
        '• App, 5 Sep 2026: ₹15,000.50',
        '• Hosting, 10 Sep 2026: ₹1,200',
        'Thank you!',
      ].join('\n'),
    );
  });
});

describe('clients of a business', () => {
  async function studio() {
    const book = await booksRepo.create('Studio');
    const till = db.get().accounts.find((a) => a.bookId === book.id)!;
    const services = db.get().categories.find((c) => c.bookId === book.id && c.short === 'Services')!;
    const acme = await clientsRepo.create({ name: ' Acme ', bookId: book.id });
    const pay = (amount: number, more: object = {}) =>
      transactionsRepo.addIncome({
        amount,
        accountId: till.id,
        categoryId: services.id,
        clientId: acme.id,
        title: 'Acme',
        ...more,
      });
    const cash = () => db.get().accounts.find((a) => a.id === till.id)!.balance;
    return { book, till, services, acme, pay, cash };
  }

  it('moves money when a client pays, not when they are billed', async () => {
    const { acme, book, pay, cash } = await studio();
    expect(acme).toMatchObject({ name: 'Acme', bookId: book.id, bills: [], received: 0 });
    const entries = db.get().transactions.length;
    await clientsRepo.addBill(acme.id, { title: 'Site', amount: 900, date: '2026-09-01' });
    expect([cash(), db.get().transactions.length]).toEqual([0, entries]);

    const paid = await pay(400);
    expect(paid.clientId).toBe(acme.id);
    expect(cash()).toBe(400);
    expect(clientStatus(await now(acme.id)).pending).toBe(500);

    // Correcting, deleting and undoing a payment all show in what is pending
    await transactionsRepo.update(paid.id, { amount: 300 });
    expect(clientStatus(await now(acme.id)).pending).toBe(600);
    const gone = await transactionsRepo.remove(paid.id);
    expect(clientStatus(await now(acme.id)).pending).toBe(900);
    await transactionsRepo.restore(gone);
    expect(clientStatus(await now(acme.id)).pending).toBe(600);
  });

  it('lets go of the client when a payment turns out to be an expense', async () => {
    const { acme, pay } = await studio();
    const paid = await pay(400);
    await transactionsRepo.update(paid.id, { type: 'expense' });
    expect(db.get().transactions.find((t) => t.id === paid.id)?.clientId).toBeUndefined();
    expect((await now(acme.id)).received).toBe(0);
  });

  it('still counts what came into a book that was closed since', async () => {
    const { acme, book, pay } = await studio();
    await pay(400);
    await booksRepo.setClosed(book.id, true);
    expect((await readRepo.transactions()).some((t) => t.clientId === acme.id)).toBe(false);
    expect((await now(acme.id)).received).toBe(400);
  });

  it('renames payments along with the client, not those with words of their own', async () => {
    const { acme, book, pay } = await studio();
    const named = await pay(100);
    const own = await pay(200, { title: 'Advance for the site' });
    await clientsRepo.update(acme.id, { name: 'Acme Ltd', bookId: book.id });
    const title = (id: string) => db.get().transactions.find((t) => t.id === id)!.title;
    expect([title(named.id), title(own.id)]).toEqual(['Acme Ltd', 'Advance for the site']);
  });

  it('keeps two clients of a book apart by name, and a removed one out of the way', async () => {
    const { acme, book } = await studio();
    const taken = "You already have a client named 'acme'.";
    expect(await failure(clientsRepo.create({ name: 'acme', bookId: book.id }))).toBe(taken);
    expect(await failure(clientsRepo.create({ name: 'acme', bookId: PERSONAL_BOOK_ID }))).toBe('no error');
    expect(await failure(clientsRepo.create({ name: '  ', bookId: book.id }))).toBe(
      'Give the client a name.',
    );

    await clientsRepo.setRemoved(acme.id, true);
    expect((await now(acme.id)).removed).toBe(true);
    expect(await failure(clientsRepo.create({ name: 'acme', bookId: book.id }))).toBe('no error');
    expect(await failure(clientsRepo.setRemoved(acme.id, false))).toBe(
      "You already have a client named 'Acme'.",
    );
  });

  it('corrects and deletes a bill, and refuses one that says nothing', async () => {
    const { acme } = await studio();
    const made = await clientsRepo.addBill(acme.id, { title: 'Site', amount: 900, date: '2026-09-01' });
    await clientsRepo.updateBill(acme.id, made.id, { title: ' App ', amount: 750.25, date: '2026-09-02' });
    expect((await now(acme.id)).bills).toEqual([
      { id: made.id, title: 'App', amount: 750.25, date: '2026-09-02' },
    ]);
    await clientsRepo.removeBill(acme.id, made.id);
    expect((await now(acme.id)).bills).toEqual([]);

    const wrong = (b: Partial<ClientBill>) =>
      failure(clientsRepo.addBill(acme.id, { title: 'Site', amount: 1, date: '2026-09-01', ...b }));
    expect(await wrong({ title: ' ' })).toBe('Say what the bill is for.');
    expect(await wrong({ amount: 0 })).toBe('Enter an amount.');
  });
});

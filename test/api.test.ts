import request from 'supertest';
import pino from 'pino';
import { Application } from 'express';
import { SqliteWalletStore } from '../src/db/store';
import { createCounters } from '../src/metrics';
import { WalletService } from '../src/services/wallet.service';
import { createApp } from '../src/app';

const silent = pino({ level: 'silent' });

function makeApp() {
  const store = new SqliteWalletStore(':memory:');
  const counters = createCounters();
  const service = new WalletService(store, counters);
  const app = createApp({ service, counters, store, logger: silent });
  return { app, store };
}

async function createAccount(app: Application, body: Record<string, unknown>) {
  const res = await request(app).post('/accounts').send(body);
  return res.body.account as { id: string; balance: number };
}

describe('wallet API', () => {
  it('creates accounts and transfers funds (201)', async () => {
    const { app } = makeApp();
    const a = await createAccount(app, { name: 'A', currency: 'USD', initialBalance: 1000 });
    const b = await createAccount(app, { name: 'B' }); // currency defaults to USD
    const res = await request(app)
      .post('/transfers')
      .send({ fromAccountId: a.id, toAccountId: b.id, amount: 300 });
    expect(res.status).toBe(201);
    expect(res.body.deduped).toBe(false);
    expect((await request(app).get(`/accounts/${a.id}`)).body.account.balance).toBe(700);
    expect((await request(app).get(`/accounts/${b.id}`)).body.account.balance).toBe(300);
  });

  it('is idempotent: replay with the same key returns 200 and does not double-spend', async () => {
    const { app } = makeApp();
    const a = await createAccount(app, { name: 'A', currency: 'USD', initialBalance: 1000 });
    const b = await createAccount(app, { name: 'B', currency: 'USD' });
    const first = await request(app)
      .post('/transfers')
      .set('Idempotency-Key', 'abc')
      .send({ fromAccountId: a.id, toAccountId: b.id, amount: 300 });
    const second = await request(app)
      .post('/transfers')
      .set('Idempotency-Key', 'abc')
      .send({ fromAccountId: a.id, toAccountId: b.id, amount: 300 });
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.transfer.id).toBe(first.body.transfer.id);
    expect((await request(app).get(`/accounts/${a.id}`)).body.account.balance).toBe(700);
  });

  it('rejects overdraft with 422 insufficient_funds', async () => {
    const { app } = makeApp();
    const a = await createAccount(app, { name: 'A', currency: 'USD', initialBalance: 100 });
    const b = await createAccount(app, { name: 'B', currency: 'USD' });
    const res = await request(app)
      .post('/transfers')
      .send({ fromAccountId: a.id, toAccountId: b.id, amount: 999999 });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe('insufficient_funds');
  });

  it('rejects a same-account transfer with 400', async () => {
    const { app } = makeApp();
    const a = await createAccount(app, { name: 'A', currency: 'USD', initialBalance: 100 });
    const res = await request(app)
      .post('/transfers')
      .send({ fromAccountId: a.id, toAccountId: a.id, amount: 10 });
    expect(res.status).toBe(400);
  });

  it('validates the transfer body (400)', async () => {
    const { app } = makeApp();
    const res = await request(app).post('/transfers').send({ fromAccountId: 'x', amount: -5 });
    expect(res.status).toBe(400);
  });

  it('returns 404 for an unknown account and an unknown route', async () => {
    const { app } = makeApp();
    expect((await request(app).get('/accounts/nope')).status).toBe(404);
    expect((await request(app).get('/nope')).status).toBe(404);
  });

  it('exposes the ledger and Prometheus metrics with a conserved total', async () => {
    const { app } = makeApp();
    const a = await createAccount(app, { name: 'A', currency: 'USD', initialBalance: 1000 });
    const b = await createAccount(app, { name: 'B', currency: 'USD' });
    await request(app)
      .post('/transfers')
      .send({ fromAccountId: a.id, toAccountId: b.id, amount: 250 });
    const ledger = await request(app).get(`/accounts/${a.id}/ledger`);
    expect(ledger.status).toBe(200);
    expect(ledger.body.ledger.length).toBe(2); // opening + debit
    const metrics = await request(app).get('/metrics');
    expect(metrics.text).toContain('wallet_transfers_completed_total 1');
    expect(metrics.text).toContain('wallet_total_balance 1000');
  });

  it('health check returns ok', async () => {
    const { app } = makeApp();
    const res = await request(app).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });
});

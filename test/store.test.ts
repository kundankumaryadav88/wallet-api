import { SqliteWalletStore } from '../src/db/store';
import {
  CurrencyMismatchError,
  IdempotencyConflictError,
  InsufficientFundsError,
  NotFoundError,
} from '../src/domain/errors';

const make = () => new SqliteWalletStore(':memory:');

describe('SqliteWalletStore', () => {
  it('creates an account with an opening ledger entry', () => {
    const s = make();
    const a = s.createAccount({ name: 'Alice', currency: 'USD', initialBalance: 1000 });
    expect(a.balance).toBe(1000);
    expect(a.version).toBe(0);
    const ledger = s.getLedger(a.id);
    expect(ledger.length).toBe(1);
    expect(ledger[0]!.amount).toBe(1000);
    expect(ledger[0]!.balanceAfter).toBe(1000);
    expect(ledger[0]!.transferId).toBeNull();
    s.close();
  });

  it('transfers funds atomically with double-entry ledger rows and conserves total', () => {
    const s = make();
    const a = s.createAccount({ name: 'A', currency: 'USD', initialBalance: 1000 });
    const b = s.createAccount({ name: 'B', currency: 'USD' });
    const { transfer, deduped } = s.transfer({ fromAccountId: a.id, toAccountId: b.id, amount: 300 });
    expect(deduped).toBe(false);
    expect(transfer.amount).toBe(300);
    expect(s.getAccount(a.id)!.balance).toBe(700);
    expect(s.getAccount(b.id)!.balance).toBe(300);
    expect(s.getAccount(a.id)!.version).toBe(1);
    expect(s.getLedger(a.id).map((e) => e.amount)).toEqual([1000, -300]);
    expect(s.getLedger(b.id).map((e) => e.amount)).toEqual([300]);
    expect(s.totalBalance()).toBe(1000); // money conserved
    s.close();
  });

  it('is idempotent: same key returns the original transfer without moving funds again', () => {
    const s = make();
    const a = s.createAccount({ name: 'A', currency: 'USD', initialBalance: 1000 });
    const b = s.createAccount({ name: 'B', currency: 'USD' });
    const first = s.transfer({ fromAccountId: a.id, toAccountId: b.id, amount: 300, idempotencyKey: 'k1' });
    const second = s.transfer({ fromAccountId: a.id, toAccountId: b.id, amount: 300, idempotencyKey: 'k1' });
    expect(first.deduped).toBe(false);
    expect(second.deduped).toBe(true);
    expect(second.transfer.id).toBe(first.transfer.id);
    expect(s.getAccount(a.id)!.balance).toBe(700);
    s.close();
  });

  it('rejects an idempotency key reused with different parameters', () => {
    const s = make();
    const a = s.createAccount({ name: 'A', currency: 'USD', initialBalance: 1000 });
    const b = s.createAccount({ name: 'B', currency: 'USD' });
    s.transfer({ fromAccountId: a.id, toAccountId: b.id, amount: 300, idempotencyKey: 'k1' });
    expect(() =>
      s.transfer({ fromAccountId: a.id, toAccountId: b.id, amount: 999, idempotencyKey: 'k1' }),
    ).toThrow(IdempotencyConflictError);
    s.close();
  });

  it('rejects overdraft and rolls back (no balance or ledger change)', () => {
    const s = make();
    const a = s.createAccount({ name: 'A', currency: 'USD', initialBalance: 100 });
    const b = s.createAccount({ name: 'B', currency: 'USD' });
    expect(() => s.transfer({ fromAccountId: a.id, toAccountId: b.id, amount: 500 })).toThrow(
      InsufficientFundsError,
    );
    expect(s.getAccount(a.id)!.balance).toBe(100);
    expect(s.getAccount(b.id)!.balance).toBe(0);
    expect(s.getLedger(b.id).length).toBe(0);
    s.close();
  });

  it('rejects cross-currency transfers', () => {
    const s = make();
    const a = s.createAccount({ name: 'A', currency: 'USD', initialBalance: 1000 });
    const b = s.createAccount({ name: 'B', currency: 'EUR' });
    expect(() => s.transfer({ fromAccountId: a.id, toAccountId: b.id, amount: 100 })).toThrow(
      CurrencyMismatchError,
    );
    s.close();
  });

  it('throws NotFound for a missing account on either side', () => {
    const s = make();
    const a = s.createAccount({ name: 'A', currency: 'USD', initialBalance: 1000 });
    expect(() => s.transfer({ fromAccountId: a.id, toAccountId: 'nope', amount: 100 })).toThrow(
      NotFoundError,
    );
    expect(() => s.transfer({ fromAccountId: 'nope', toAccountId: a.id, amount: 100 })).toThrow(
      NotFoundError,
    );
    s.close();
  });

  it('rejects a negative initial balance', () => {
    const s = make();
    expect(() => s.createAccount({ name: 'A', currency: 'USD', initialBalance: -5 })).toThrow();
    s.close();
  });
});

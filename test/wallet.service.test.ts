import { SqliteWalletStore } from '../src/db/store';
import { WalletService } from '../src/services/wallet.service';
import { createCounters } from '../src/metrics';
import { NotFoundError, ValidationError } from '../src/domain/errors';

function setup() {
  const store = new SqliteWalletStore(':memory:');
  const counters = createCounters();
  const service = new WalletService(store, counters);
  return { store, counters, service };
}

describe('WalletService', () => {
  it('creates accounts and counts them', () => {
    const { service, counters } = setup();
    const a = service.createAccount({ name: 'A', currency: 'USD', initialBalance: 500 });
    expect(a.balance).toBe(500);
    expect(counters.accountsCreated).toBe(1);
  });

  it('rejects a transfer to the same account', () => {
    const { service } = setup();
    const a = service.createAccount({ name: 'A', currency: 'USD', initialBalance: 500 });
    expect(() => service.transfer({ fromAccountId: a.id, toAccountId: a.id, amount: 10 }, null)).toThrow(
      ValidationError,
    );
  });

  it('validates the amount is a positive integer', () => {
    const { service } = setup();
    const a = service.createAccount({ name: 'A', currency: 'USD', initialBalance: 500 });
    const b = service.createAccount({ name: 'B', currency: 'USD' });
    expect(() => service.transfer({ fromAccountId: a.id, toAccountId: b.id, amount: 0 }, null)).toThrow(
      ValidationError,
    );
    expect(() =>
      service.transfer({ fromAccountId: a.id, toAccountId: b.id, amount: 1.5 }, null),
    ).toThrow(ValidationError);
  });

  it('increments completed vs deduped counters', () => {
    const { service, counters } = setup();
    const a = service.createAccount({ name: 'A', currency: 'USD', initialBalance: 500 });
    const b = service.createAccount({ name: 'B', currency: 'USD' });
    service.transfer({ fromAccountId: a.id, toAccountId: b.id, amount: 100 }, 'key1');
    service.transfer({ fromAccountId: a.id, toAccountId: b.id, amount: 100 }, 'key1');
    expect(counters.transfersCompleted).toBe(1);
    expect(counters.transfersDeduped).toBe(1);
  });

  it('counts insufficient-funds rejections', () => {
    const { service, counters } = setup();
    const a = service.createAccount({ name: 'A', currency: 'USD', initialBalance: 50 });
    const b = service.createAccount({ name: 'B', currency: 'USD' });
    expect(() => service.transfer({ fromAccountId: a.id, toAccountId: b.id, amount: 100 }, null)).toThrow();
    expect(counters.transfersRejected).toBe(1);
  });

  it('throws NotFound for unknown account, ledger, and transfer', () => {
    const { service } = setup();
    expect(() => service.getAccount('nope')).toThrow(NotFoundError);
    expect(() => service.getTransfer('nope')).toThrow(NotFoundError);
    expect(() => service.getLedger('nope')).toThrow(NotFoundError);
  });
});

# Wallet API

A small, production-minded **wallet / ledger API** in TypeScript. It manages accounts and moves
money between them **correctly** — the concerns that matter when the data is money:
**ACID transfers, idempotency, overdraft protection, a double-entry ledger, integer-money
arithmetic, and optimistic-locking concurrency safety**.

## Why this exists

A CRUD "wallet" is easy; a *correct* one is not. This service is built around the questions an
interviewer actually probes: *what happens when a transfer is retried, when two transfers race,
when a balance would go negative, or when the process crashes mid-transfer.*

## Design decisions

| Concern | Approach |
| --- | --- |
| **Atomicity** | A transfer's idempotency check, both balance updates, and both ledger writes run in a **single SQLite transaction**. Any error throws and the whole thing rolls back — money is never half-moved. |
| **Idempotency** | `POST /transfers` accepts an `Idempotency-Key`. A duplicate returns the **original** transfer instead of moving funds again (enforced by a partial unique index). Reusing a key with **different** parameters is rejected with `409`, not silently mis-replayed. |
| **Concurrency safety** | Balances are updated with an **optimistic-lock** guard: `UPDATE … WHERE id=? AND version=?`, asserting exactly one row changed. A concurrent modification is detected (`409`) instead of causing a lost update. |
| **Overdraft protection** | A transfer that would take a balance negative is rejected with `422` before any write. |
| **Integer money** | Balances are stored in **minor units (integer cents)** — never floats, which can't represent values like `0.10` exactly. Currency is tracked per account; cross-currency transfers are rejected. |
| **Double-entry ledger** | Every movement writes two immutable ledger rows (a debit and a credit) with a running `balance_after`, giving a full, auditable history. Opening balances are recorded as a ledger entry too. |
| **Observability** | `/healthz` probes storage; `/metrics` exposes counters plus a `wallet_total_balance` **invariant gauge** — with only internal transfers it must never change, so a drift signals a money bug. |
| **Errors** | Typed `AppError`s carry an HTTP status + stable `code`; a single error handler maps them, so routes stay thin. |

## Data model

- `accounts(id, name, currency, balance, version, created_at, updated_at)` — `balance` in minor
  units, `version` for optimistic locking.
- `transfers(id, idempotency_key, from_account_id, to_account_id, amount, currency, status, created_at)`
  — partial unique index on `idempotency_key`.
- `ledger_entries(id, account_id, transfer_id, amount, balance_after, created_at)` — immutable;
  `transfer_id` is `NULL` for opening deposits.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/accounts` | Create an account (optional `initialBalance`). |
| `GET` | `/accounts/:id` | Account + balance. |
| `GET` | `/accounts/:id/ledger` | Immutable transaction history. |
| `POST` | `/transfers` | Move funds. `Idempotency-Key` header, atomic, overdraft-checked. |
| `GET` | `/transfers/:id` | Fetch a transfer. |
| `GET` | `/healthz`, `/metrics` | Probe + Prometheus. |

Full contract in [`openapi.yaml`](./openapi.yaml).

## Getting started

```bash
npm install
npm run dev          # start on :3000 (tsx watch)
npm test             # run the suite
npm run test:cov     # tests + coverage
npm run typecheck    # strict tsc, no emit
npm run build        # compile to dist/
```

Storage defaults to `./data/wallet.db`. Set `DB_PATH=:memory:` for an ephemeral ledger.

### Walkthrough

```bash
# create two accounts (amounts are in minor units, e.g. cents)
A=$(curl -sX POST localhost:3000/accounts -H 'content-type: application/json' \
      -d '{"name":"Alice","initialBalance":1000}' | jq -r .account.id)
B=$(curl -sX POST localhost:3000/accounts -H 'content-type: application/json' \
      -d '{"name":"Bob"}' | jq -r .account.id)

# transfer 300; retrying with the same Idempotency-Key does NOT move funds twice
curl -sX POST localhost:3000/transfers -H 'content-type: application/json' \
  -H 'Idempotency-Key: pay-1' -d "{\"fromAccountId\":\"$A\",\"toAccountId\":\"$B\",\"amount\":300}"
curl -sX POST localhost:3000/transfers -H 'content-type: application/json' \
  -H 'Idempotency-Key: pay-1' -d "{\"fromAccountId\":\"$A\",\"toAccountId\":\"$B\",\"amount\":300}"

# overdraft is rejected (422); the ledger and metrics stay consistent
curl -s localhost:3000/accounts/$A/ledger
curl -s localhost:3000/metrics    # wallet_total_balance stays 1000
```

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `LOG_LEVEL` | `info` | pino log level |
| `DB_PATH` | `./data/wallet.db` | SQLite file, or `:memory:` |

## Testing & CI

Jest + supertest cover money validation, the store (atomic transfer, idempotency + conflict,
overdraft rollback, currency mismatch, conservation), the service, and the HTTP API. A coverage
threshold is enforced in `jest.config.js`. GitHub Actions runs type-check + tests with coverage on
every push and PR.

## Docker

```bash
docker build -t wallet-api .
docker run -p 3000:3000 -e DB_PATH=:memory: wallet-api
```

## Production notes (honest limitations)

- Single-node SQLite. For horizontal scale, move to Postgres (`SELECT … FOR UPDATE` / serializable
  isolation) — the `WalletStore` interface is the seam for that swap.
- Single-currency transfers only (cross-currency is rejected, not converted). No FX, fees, or
  reversals — deliberately out of scope to keep the core focused on correctness.
- No authn/authz; add an auth layer before real use.

## License

MIT

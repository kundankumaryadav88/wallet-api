import { Request, Response, Router } from 'express';
import { WalletService } from '../services/wallet.service';
import { Counters, renderPrometheus } from '../metrics';
import { WalletStore } from '../db/store';
import { createAccountSchema, transferSchema } from './validation';

export interface RouterDeps {
  service: WalletService;
  counters: Counters;
  store: WalletStore;
}

// Thrown AppErrors propagate to the central error handler (Express forwards sync throws),
// so handlers stay free of try/catch and just validate + delegate.
export function createRouter(deps: RouterDeps): Router {
  const { service, counters, store } = deps;
  const router = Router();

  router.get('/healthz', (_req: Request, res: Response) => {
    try {
      store.accountCount();
      res.status(200).json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });

  router.get('/metrics', (_req: Request, res: Response) => {
    res.type('text/plain; version=0.0.4').send(renderPrometheus(counters, store));
  });

  router.post('/accounts', (req: Request, res: Response) => {
    const parsed = createAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'validation_error', details: parsed.error.issues });
    }
    const account = service.createAccount(parsed.data);
    return res.status(201).json({ account });
  });

  router.get('/accounts/:id', (req: Request, res: Response) => {
    return res.status(200).json({ account: service.getAccount(req.params.id ?? '') });
  });

  router.get('/accounts/:id/ledger', (req: Request, res: Response) => {
    return res.status(200).json({ ledger: service.getLedger(req.params.id ?? '') });
  });

  router.post('/transfers', (req: Request, res: Response) => {
    const parsed = transferSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'validation_error', details: parsed.error.issues });
    }
    const idempotencyKey = req.header('Idempotency-Key') ?? null;
    const { transfer, deduped } = service.transfer(parsed.data, idempotencyKey);
    return res.status(deduped ? 200 : 201).json({ transfer, deduped });
  });

  router.get('/transfers/:id', (req: Request, res: Response) => {
    return res.status(200).json({ transfer: service.getTransfer(req.params.id ?? '') });
  });

  return router;
}

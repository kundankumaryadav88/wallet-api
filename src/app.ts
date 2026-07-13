import express, { Application, NextFunction, Request, Response } from 'express';
import pinoHttp from 'pino-http';
import { Logger } from './logger';
import { AppError } from './domain/errors';
import { RouterDeps, createRouter } from './api/routes';

export interface AppDeps extends RouterDeps {
  logger: Logger;
}

export function createApp(deps: AppDeps): Application {
  const app = express();
  app.use(express.json());
  app.use(pinoHttp({ logger: deps.logger }));
  app.use(createRouter(deps));

  // Unmatched routes.
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'not_found' });
  });

  // Central error handler: typed AppErrors map to their status + code; anything else is a 500.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      return res.status(err.statusCode).json({ error: err.code, message: err.message });
    }
    const message = err instanceof Error ? err.message : 'internal_error';
    deps.logger.error({ err: message }, 'unhandled error');
    return res.status(500).json({ error: 'internal_error' });
  });

  return app;
}

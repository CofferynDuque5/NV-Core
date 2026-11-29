import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

const HEADER = "x-request-id";

/**
 * Ensure every request carries a correlation id: reuse an inbound `x-request-id`
 * or mint one, expose it on the request headers and echo it in the response so
 * clients and logs can correlate a single request across the stack.
 */
const SAFE_ID = /^[A-Za-z0-9._:-]{1,100}$/;

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const existing = req.headers[HEADER];
  const given = Array.isArray(existing) ? existing[0] : existing;
  // Only reuse a caller's id when it looks like an id: it is echoed back and
  // written to every log line, so free text could forge or flood log entries.
  const id = given && SAFE_ID.test(given) ? given : randomUUID();
  req.headers[HEADER] = id;
  res.setHeader(HEADER, id);
  next();
}

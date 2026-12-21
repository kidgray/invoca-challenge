import type { Response } from 'express';

export interface InvalidParam { name: string; reason: string }

// design §7.2: errors are RFC 9457 problem+json.
export function problem(res: Response, status: number, title: string, detail?: string, invalidParams?: InvalidParam[]): void {
  res
    .status(status)
    .type('application/problem+json')
    .send(JSON.stringify({
      type: 'about:blank', title, status,
      ...(detail ? { detail } : {}),
      ...(invalidParams ? { invalidParams } : {}),
    }));
}

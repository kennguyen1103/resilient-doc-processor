/*
 * Mock vendor submission API (T15, ADR-0003). Test tool only: Node 24, no dependencies, run with
 * Node's type stripping. Imports only `node:` builtins so tests can start it in-process.
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export const MOCK_VENDOR_SCENARIOS = [
  'ok',
  '5xx_then_ok',
  '5xx_always',
  'rate_limit_then_ok',
  'accept_then_timeout',
  'reject',
] as const;
export type MockVendorScenario = (typeof MOCK_VENDOR_SCENARIOS)[number];

export interface MockVendorSettings {
  scenario: MockVendorScenario;
  /** `*_then_ok`: requests 1..failures of each idempotency key fail. */
  failures: number;
  /** `Retry-After` (seconds) of the simulated 429. */
  retryAfterSeconds: number;
}

interface VendorRecord {
  idempotencyKey: string;
  vendorReference: string;
  payloadHash: string;
  payload: unknown;
  createdAt: string;
}

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | 'hang';

const PATH = '/vendor/v1/submissions';

const error = (
  status: number,
  code: string,
  message: string,
  headers?: Record<string, string>,
) => ({
  status,
  headers,
  body: { error: { code, message } },
});

export function createMockVendorServer(
  startup: Partial<MockVendorSettings> = {},
  log?: (entry: object) => void,
) {
  const initial: MockVendorSettings = {
    scenario: 'ok',
    failures: 3,
    retryAfterSeconds: 2,
    ...startup,
  };
  let settings = { ...initial };
  let records = new Map<string, VendorRecord>();
  let requestCounts = new Map<string, number>();

  const state = () => ({
    ...settings,
    records: [...records.values()],
    requestCounts: Object.fromEntries(requestCounts),
  });

  function submit(key: string | undefined, payload: unknown): Reply {
    if (!key) return error(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key header is required.');
    if (!isObject(payload)) return error(400, 'INVALID_PAYLOAD', 'Body must be a JSON object.');

    const count = (requestCounts.get(key) ?? 0) + 1;
    requestCounts.set(key, count);
    const failing = count <= settings.failures;
    const { scenario } = settings;

    if (scenario === '5xx_always' || (scenario === '5xx_then_ok' && failing)) {
      return error(503, 'SERVICE_UNAVAILABLE', 'Vendor is temporarily unavailable.');
    }
    if (scenario === 'rate_limit_then_ok' && failing) {
      return error(429, 'RATE_LIMITED', 'Too many requests.', {
        'retry-after': String(settings.retryAfterSeconds),
      });
    }
    if (scenario === 'reject') {
      return error(400, 'PAYLOAD_REJECTED', 'Payload rejected by vendor validation.');
    }

    const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const existing = records.get(key);
    if (existing) {
      return existing.payloadHash === payloadHash
        ? { status: 409, body: { vendorReference: existing.vendorReference } }
        : error(
            422,
            'IDEMPOTENCY_KEY_REUSED',
            'Idempotency-Key was used with a different payload.',
          );
    }

    const vendorReference = `VND-${String(records.size + 1).padStart(6, '0')}`;
    records.set(key, {
      idempotencyKey: key,
      vendorReference,
      payloadHash,
      payload,
      createdAt: new Date().toISOString(),
    });
    // accept_then_timeout: the record is stored but the client never gets an answer.
    return scenario === 'accept_then_timeout' ? 'hang' : { status: 201, body: { vendorReference } };
  }

  function route(method: string, path: string, key: string | undefined, body: unknown): Reply {
    if (method === 'POST' && path === PATH) return submit(key, body);
    if (method === 'GET' && path.startsWith(`${PATH}/`)) {
      const record = records.get(decodeURIComponent(path.slice(PATH.length + 1)));
      if (!record) return error(404, 'NOT_FOUND', 'Submission not found.');
      const { idempotencyKey, vendorReference, payloadHash, createdAt } = record;
      return { status: 200, body: { idempotencyKey, vendorReference, payloadHash, createdAt } };
    }
    if (method === 'PUT' && path === '/__admin/scenario') {
      if (!isObject(body) || !MOCK_VENDOR_SCENARIOS.includes(body.scenario as MockVendorScenario)) {
        return error(400, 'INVALID_SCENARIO', `scenario must be one of: ${MOCK_VENDOR_SCENARIOS}`);
      }
      settings = { ...settings, ...(body as Partial<MockVendorSettings>) };
      return { status: 200, body: settings };
    }
    if (method === 'GET' && path === '/__admin/state') return { status: 200, body: state() };
    if (method === 'POST' && path === '/__admin/reset') {
      settings = { ...initial };
      records = new Map();
      requestCounts = new Map();
      return { status: 204 };
    }
    if (method === 'GET' && path === '/health') return { status: 200, body: { status: 'ok' } };
    return error(404, 'NOT_FOUND', 'Route not found.');
  }

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const method = req.method ?? 'GET';
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    const key = req.headers['idempotency-key'] as string | undefined;
    const reply = route(method, path, key, await readJson(req));
    if (reply === 'hang') return;
    const json = reply.body === undefined ? undefined : JSON.stringify(reply.body);
    res.writeHead(reply.status, {
      ...reply.headers,
      ...(json ? { 'content-type': 'application/json' } : {}),
    });
    res.end(json);
    log?.({ method, path, status: reply.status, idempotencyKey: key });
  });

  return {
    server,
    state,
    /** Port 0 (default) picks a free port. */
    listen(port = 0, host = '127.0.0.1'): Promise<{ port: number; baseUrl: string }> {
      return new Promise((resolve) =>
        server.listen(port, host, () => {
          const { port: actual } = server.address() as AddressInfo;
          resolve({ port: actual, baseUrl: `http://127.0.0.1:${actual}` });
        }),
      );
    },
    /** Also drops requests left hanging by accept_then_timeout. */
    close(): Promise<void> {
      return new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return undefined;
  }
}

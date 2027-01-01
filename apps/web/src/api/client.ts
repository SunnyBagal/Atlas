// The only place that talks to a transport. Fixture mode swaps the transport, never the callers.
export type WireRequest = { method: string; path: string; headers: Record<string, string>; body?: string | FormData; signal?: AbortSignal };
export type Transport = (req: WireRequest) => Promise<Response>;

export const FIXTURES = import.meta.env.VITE_FIXTURES === '1';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
    this.name = 'ApiError';
  }
  /** Nothing answered: the browser is offline, or the API is down. */
  get offline() {
    return this.code === 'network' || this.code === 'unavailable';
  }
}

const httpTransport: Transport = ({ method, path, headers, body, signal }) =>
  fetch(`/api${path}`, { method, headers, body, signal, credentials: 'same-origin' });

let transport: Transport | null = null;
let csrf: string | null = null;
let onUnauthenticated: () => void = () => {};

export const setTransport = (next: Transport | null) => { transport = next; };
export const setCsrf = (token: string | null) => { csrf = token; };
export const setUnauthenticatedHandler = (fn: () => void) => { onUnauthenticated = fn; };

async function getTransport(): Promise<Transport> {
  if (transport) return transport;
  // The constant comparison lets the bundler drop the fixtures from default builds.
  if (import.meta.env.VITE_FIXTURES === '1') transport = (await import('../fixtures/server')).fixtureTransport;
  return (transport ??= httpTransport);
}

async function toError(res: Response): Promise<ApiError> {
  try {
    const { error } = (await res.json()) as { error: { code: string; message: string; details?: unknown } };
    return new ApiError(res.status, error.code, error.message, error.details);
  } catch {
    return new ApiError(res.status, `http_${res.status}`, `The API answered ${res.status} without an explanation.`);
  }
}

export async function send(method: string, path: string, options: { body?: unknown; headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json', ...options.headers };
  const form = options.body instanceof FormData ? options.body : null;
  // A form is sent as it is. The browser writes its Content-Type, because only it knows the boundary.
  if (options.body !== undefined && !form) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf;
  let res: Response;
  try {
    const wire = await getTransport();
    res = await wire({ method, path, headers, body: form ?? (options.body === undefined ? undefined : JSON.stringify(options.body)), signal: options.signal });
  } catch (cause) {
    if (options.signal?.aborted) throw cause;
    throw new ApiError(0, 'network', 'The ATLAS API did not answer.');
  }
  if (!res.ok) {
    const error = await toError(res);
    if (res.status === 401 && path !== '/session') onUnauthenticated();
    throw error;
  }
  return res;
}

export async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await send(method, path, { body, signal });
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function query(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : '';
}

const pendingKeys = new Map<string, string>();
/** A form has no JSON, so its fields and files are named. Two different files are two intents. */
const describe = (body: unknown) => JSON.stringify(body instanceof FormData ? [...body].map(([name, v]) => [name, typeof v === 'string' ? v : [v.name, v.size, v.lastModified]]) : body);

/**
 * POST with an Idempotency-Key that belongs to the intent (path and body). If the answer is lost,
 * pressing the button again sends the same key, so the work is not created twice.
 */
export async function postOnce<T>(path: string, body: unknown): Promise<T> {
  const intent = `${path} ${describe(body)}`;
  const key = pendingKeys.get(intent) ?? crypto.randomUUID();
  pendingKeys.set(intent, key);
  try {
    const res = await send('POST', path, { body, headers: { 'Idempotency-Key': key } });
    // The key is kept until the whole answer has arrived.
    const answer = (await res.json()) as T;
    pendingKeys.delete(intent);
    return answer;
  } catch (error) {
    if (error instanceof ApiError && error.status >= 400 && error.status < 500) pendingKeys.delete(intent);
    throw error;
  }
}

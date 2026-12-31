import { api } from '@/api/endpoints';
import { setCsrf } from '@/api/client';
import type { Session } from '@/api/types';

/** Trades a one-time `?token=` for a cookie, and takes it out of the address bar before anything else happens. */
export async function openSession(): Promise<Session> {
  const url = new URL(location.href);
  const token = url.searchParams.get('token');
  if (token) {
    url.searchParams.delete('token');
    history.replaceState(history.state, '', url);
  }
  return remember(token ? await api.exchangeToken(token) : await api.session());
}
export function remember(session: Session): Session {
  setCsrf(session.csrf_token);
  return session;
}

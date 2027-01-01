import { useQuery } from '@tanstack/react-query';
import { q } from '@/api/endpoints';

const list = (items: string[]) => new Intl.ListFormat('en-GB').format(items);

export type Answering = { /** Every text comes from the test model. */ test: boolean; text: string };
/** Which model writes the answers now, in words. Null while that is not known. */
export function useAnswering(): Answering | null {
  const profiles = useQuery(q.modelProfiles());
  const providers = useQuery(q.providers());
  if (!profiles.data || !providers.data) return null;
  const all = providers.data.items;
  const on = (id: string) => all.find((p) => p.id === id && p.enabled);
  const used = profiles.data.items.filter((p) => p.profile !== 'embedding' && !p.unconfigured && on(p.provider));
  const real = used.filter((p) => p.provider !== 'mock');
  if (!used.length) return { test: false, text: 'No model can answer now. Turn on a provider, then choose its model under Model profiles.' };
  if (!real.length) {
    const other = all.find((p) => p.id !== 'mock' && p.enabled);
    return { test: true, text: `Atlas answers with a test model. Its texts are made up. ${other ? `${other.label} is on: choose its model under Model profiles for real ones.` : 'Turn on Ollama for real ones.'}` };
  }
  const names = [...new Set(real.map((p) => p.provider))].map((id) => `${list([...new Set(real.filter((p) => p.provider === id).map((p) => p.model ?? ''))])} from ${on(id)!.label}`);
  const away = real.some((p) => on(p.provider)!.location === 'hosted');
  return { test: false, text: `Atlas answers with ${list(names)}. ${away ? 'Your text leaves this computer.' : 'Your text stays on this computer.'}${real.length < used.length ? ' Some profiles still use the test model, whose texts are made up.' : ''}` };
}

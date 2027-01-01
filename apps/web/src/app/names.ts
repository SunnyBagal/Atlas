import { useQuery } from '@tanstack/react-query';
import { q } from '@/api/endpoints';
import type { Approval } from '@/api/types';

/** Approvals name artifacts by id. A person can only decide about something with a name. */
export function useArtifactNames() {
  const artifacts = useQuery(q.artifacts());
  const titles = new Map(artifacts.data?.items.map((a) => [a.id, a.title]));
  return (id: string) => titles.get(id) ?? id;
}
/** Names of the affected records that the title does not already give. */
export const unsaid = (a: Approval, name: (id: string) => string) => a.affected.map(name).filter((n, i) => n !== a.affected[i] && !a.title.includes(n));
/** The page of one request, or the list when its id is not known. */
export const approvalPage = (id?: string | null) => (id ? `/approvals?id=${id}` : '/approvals');

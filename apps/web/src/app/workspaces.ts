import { workspace as career } from '@/features/career/workspace';
import { workspace as chief } from '@/features/chief/workspace';
import type { Workspace } from './workspace';

export const WORKSPACES: Workspace[] = [chief, career].filter((w) => w.tabs.length > 0);

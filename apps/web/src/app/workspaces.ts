import { workspace as build } from '@/features/build/workspace';
import { workspace as career } from '@/features/career/workspace';
import { workspace as chief } from '@/features/chief/workspace';
import { workspace as content } from '@/features/content/workspace';
import type { Workspace } from './workspace';

export const WORKSPACES: Workspace[] = [chief, career, content, build].filter((w) => w.tabs.length > 0);

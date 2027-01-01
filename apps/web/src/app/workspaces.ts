import { workspace as architect } from '@/features/architect/workspace';
import { workspace as build } from '@/features/build/workspace';
import { workspace as career } from '@/features/career/workspace';
import { workspace as chief } from '@/features/chief/workspace';
import { workspace as content } from '@/features/content/workspace';
import { workspace as intel } from '@/features/intel/workspace';
import { workspace as research } from '@/features/research/workspace';
import type { Workspace } from './workspace';

export const WORKSPACES: Workspace[] = [chief, career, content, build, research, intel, architect].filter((w) => w.tabs.length > 0);

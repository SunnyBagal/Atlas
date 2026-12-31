import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { Tooltip } from 'radix-ui';
import type { ReactElement } from 'react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { makeClient, routes } from '@/app/app';

const wrap = (ui: ReactElement) => <QueryClientProvider client={makeClient()}><Tooltip.Provider>{ui}</Tooltip.Provider></QueryClientProvider>;
export function renderApp(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return { router, ...render(wrap(<RouterProvider router={router} />)) };
}
export const renderAlone = (ui: ReactElement) => render(wrap(<RouterProvider router={createMemoryRouter([{ path: '*', element: ui }])} />));

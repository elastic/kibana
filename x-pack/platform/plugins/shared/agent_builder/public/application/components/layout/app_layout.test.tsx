/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { EuiProvider, useIsWithinMaxBreakpoint } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from '@kbn/shared-ux-router';
import { AppLayout } from './app_layout';

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  useIsWithinMaxBreakpoint: jest.fn(),
}));

jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { analytics: { reportEvent: jest.fn() } } }),
}));

jest.mock('@kbn/app-header', () => ({ SuppressChromeBackButton: () => null }));

jest.mock('@kbn/shared-ux-page-kibana-template', () => {
  const KibanaPageTemplate = ({ pageSideBar, children }: Record<string, React.ReactNode>) => (
    <div>
      <aside>{pageSideBar}</aside>
      <main>{children}</main>
    </div>
  );
  KibanaPageTemplate.Section = ({ children }: { children: React.ReactNode }) => <>{children}</>;
  return { KibanaPageTemplate };
});

jest.mock('./unified_sidebar/unified_sidebar', () => ({
  SIDEBAR_WIDTH: 300,
  CONDENSED_SIDEBAR_WIDTH: 64,
  UnifiedSidebar: ({
    isCondensed,
    onToggleCondensed,
  }: {
    isCondensed: boolean;
    onToggleCondensed: () => void;
  }) => (
    <button
      data-test-subj="sidebar"
      data-condensed={String(isCondensed)}
      onClick={onToggleCondensed}
    >
      toggle
    </button>
  ),
}));

const mockIsNarrow = useIsWithinMaxBreakpoint as jest.Mock;

const renderLayout = () =>
  render(
    <EuiProvider>
      <MemoryRouter>
        <AppLayout>
          <div>chat</div>
        </AppLayout>
      </MemoryRouter>
    </EuiProvider>
  );

describe('AppLayout', () => {
  it('lets the user expand the sidebar in the page on wide screens', async () => {
    mockIsNarrow.mockReturnValue(false);
    renderLayout();

    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-condensed', 'false');

    await userEvent.click(screen.getByTestId('sidebar'));

    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-condensed', 'true');
    expect(screen.queryByTestId('agentBuilderSidebarFlyout')).not.toBeInTheDocument();
  });

  describe('on narrow screens', () => {
    beforeEach(() => mockIsNarrow.mockReturnValue(true));

    it('keeps the sidebar collapsed in the page', () => {
      renderLayout();

      expect(screen.getByTestId('sidebar')).toHaveAttribute('data-condensed', 'true');
      expect(screen.queryByTestId('agentBuilderSidebarFlyout')).not.toBeInTheDocument();
    });

    it('expands the sidebar in a flyout over the chat, leaving the page sidebar collapsed', async () => {
      renderLayout();

      await userEvent.click(screen.getByTestId('sidebar'));

      const flyout = screen.getByTestId('agentBuilderSidebarFlyout');
      expect(flyout.querySelector('[data-test-subj="sidebar"]')).toHaveAttribute(
        'data-condensed',
        'false'
      );
      expect(screen.getAllByTestId('sidebar')[0]).toHaveAttribute('data-condensed', 'true');
    });

    it('closes the flyout from the sidebar toggle', async () => {
      renderLayout();
      await userEvent.click(screen.getByTestId('sidebar'));

      await userEvent.click(
        screen.getByTestId('agentBuilderSidebarFlyout').querySelector('button') as HTMLElement
      );

      expect(screen.queryByTestId('agentBuilderSidebarFlyout')).not.toBeInTheDocument();
    });
  });
});

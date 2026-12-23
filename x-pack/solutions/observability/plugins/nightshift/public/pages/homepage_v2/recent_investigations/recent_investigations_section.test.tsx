/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { NIGHTSHIFT_UI_PRIVILEGES } from '@kbn/nightshift-shared';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import { RecentInvestigationsSection } from './recent_investigations_section';
import { useRecentInvestigations } from './use_recent_investigations';

jest.mock('../../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));
jest.mock('../../../hooks/use_format_timestamp', () => ({
  useFormatTimestamp: () => (timestamp: string) => timestamp,
}));
jest.mock('./use_recent_investigations');
jest.mock('../../../components/start_investigation_panel', () => ({
  StartInvestigationPanel: () => <div data-test-subj="startInvestigationModal" />,
}));

let mockServiceAccount: { isLoading: boolean; isSuccess: boolean; data?: object };
jest.mock('../../../data/service_accounts/use_investigator_service_account', () => ({
  ...jest.requireActual('../../../data/service_accounts/use_investigator_service_account'),
  useInvestigatorServiceAccount: () => mockServiceAccount,
}));

const mockUseKibana = useKibana as jest.Mock;
const mockUseRecentInvestigations = useRecentInvestigations as jest.Mock;

const SET_UP = { installed: true, enabled: true, bound: true, serviceAccountsEnabled: true };
const NOT_SET_UP = { installed: false, enabled: null, serviceAccountsEnabled: true };

const investigation = {
  id: 'investigation-1',
  title: 'Checkout latency is up',
  title_pending: false,
  subjects: [],
  created_at: '2026-01-01T00:00:00.000Z',
  in_progress: false,
  metadata: { status: 'open', severity: 'high' },
} as unknown as InvestigationSummary;

const renderSection = ({
  investigations = [],
  canManage = true,
  status = SET_UP,
}: { investigations?: InvestigationSummary[]; canManage?: boolean; status?: object } = {}) => {
  mockServiceAccount = { isLoading: false, isSuccess: true, data: status };
  mockUseRecentInvestigations.mockReturnValue({
    data: investigations,
    isLoading: false,
    error: null,
    refetch: jest.fn(),
  });
  mockUseKibana.mockReturnValue({
    services: {
      application: {
        capabilities: {
          nightshift: {
            [NIGHTSHIFT_UI_PRIVILEGES.show]: true,
            [NIGHTSHIFT_UI_PRIVILEGES.manage]: canManage,
          },
        },
        getUrlForApp: (_appId: string, { path }: { path: string }) => `/app/nightshift${path}`,
        navigateToUrl: jest.fn(),
      },
      featureFlags: { useBooleanValue: () => true },
      nightshiftInvestigations: { investigationsClient: { fetch: jest.fn() } },
      share: { url: { locators: { get: () => undefined } } },
    },
  });
  return render(
    <I18nProvider>
      <RecentInvestigationsSection />
    </I18nProvider>
  );
};

const HEADER_BUTTON = 'nightshiftHomepageV2RecentInvestigationsInvestigate';
const EMPTY_BUTTON = 'nightshiftInvestigationsEmptyInvestigate';

describe('RecentInvestigationsSection', () => {
  it('opens the start investigation modal from the empty prompt when there are no investigations', async () => {
    renderSection();

    expect(screen.queryByTestId(HEADER_BUTTON)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId(EMPTY_BUTTON));

    expect(await screen.findByTestId('startInvestigationModal')).toBeInTheDocument();
  });

  it('opens the start investigation modal from the section header when there are investigations', async () => {
    renderSection({ investigations: [investigation] });

    expect(screen.queryByTestId('nightshiftInvestigationsEmpty')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId(HEADER_BUTTON));

    expect(await screen.findByTestId('startInvestigationModal')).toBeInTheDocument();
  });

  it.each([
    ['the space is not set up', { status: NOT_SET_UP }],
    ['the user cannot manage nightshift', { canManage: false }],
  ])('offers no way to start an investigation when %s', (_, options) => {
    const { unmount } = renderSection(options);
    expect(screen.queryByTestId(EMPTY_BUTTON)).not.toBeInTheDocument();
    unmount();

    renderSection({ ...options, investigations: [investigation] });
    expect(screen.queryByTestId(HEADER_BUTTON)).not.toBeInTheDocument();
  });
});

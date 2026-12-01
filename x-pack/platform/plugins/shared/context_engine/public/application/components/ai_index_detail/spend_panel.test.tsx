/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, screen } from '@testing-library/react';
import React from 'react';
import type { AiIndexSpendResponse, SpendTotals, WorkflowSpend } from '../../../../common/spend';
import { useAiIndexSpend } from '../../hooks/use_ai_index_spend';
import { useCloudBillingUrl } from '../../hooks/use_cloud_billing_url';
import { useWorkflowNames } from '../../hooks/use_workflow_names';
import { SpendPanel } from './spend_panel';

jest.mock('../../hooks/use_ai_index_spend', () => ({
  useAiIndexSpend: jest.fn(),
}));
jest.mock('../../hooks/use_cloud_billing_url', () => ({
  useCloudBillingUrl: jest.fn(),
}));
jest.mock('../../hooks/use_workflow_names', () => ({
  useWorkflowNames: jest.fn(),
}));

const mockGetLocator = jest.fn();
jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { share: { url: { locators: { get: mockGetLocator } } } } }),
}));

const mockUseAiIndexSpend = jest.mocked(useAiIndexSpend);
const mockUseCloudBillingUrl = jest.mocked(useCloudBillingUrl);
const mockUseWorkflowNames = jest.mocked(useWorkflowNames);

const totals = (
  costUsd: number,
  { unpriced = 0, cached = 0 }: { unpriced?: number; cached?: number } = {}
): SpendTotals => ({
  cost_usd: costUsd,
  unpriced_tokens: unpriced,
  tokens: { input_tokens: 12_000, output_tokens: 3_000, cached_tokens: cached },
});

const workflowSpend = (id: string, spend: SpendTotals, removed = false): WorkflowSpend => ({
  workflow_id: id,
  removed,
  spend,
});

const spendResponse = (overrides: Partial<AiIndexSpendResponse> = {}): AiIndexSpendResponse => ({
  ai_index_id: 'my-ai-index',
  period: { start: '2026-12-01T00:00:00.000Z', end: '2027-01-01T00:00:00.000Z' },
  pricing: { source: 'elastic_price_catalog' },
  ai_index: totals(12.5),
  workflows: [],
  token_usage_dashboard_readable: false,
  ...overrides,
});

const mockSpend = (spend: AiIndexSpendResponse) =>
  mockUseAiIndexSpend.mockReturnValue({ spend, isLoading: false, error: undefined });

const renderPanel = () =>
  render(
    <I18nProvider>
      <EuiProvider>
        <SpendPanel aiIndexId="my-ai-index" />
      </EuiProvider>
    </I18nProvider>
  );

describe('SpendPanel', () => {
  beforeEach(() => {
    mockSpend(spendResponse());
    mockUseCloudBillingUrl.mockReturnValue(undefined);
    mockUseWorkflowNames.mockReturnValue(new Map());
    mockGetLocator.mockReturnValue(undefined);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('window', () => {
    it('shows the first day, the last day and the reset day of the window in UTC', () => {
      renderPanel();

      expect(
        screen.getByText(
          /from Dec 1, 2026 to Dec 31, 2026 \(UTC\)\. The period resets on Jan 1, 2027/
        )
      ).toBeInTheDocument();
    });
  });

  describe('headline', () => {
    it('shows the estimated cost', () => {
      renderPanel();

      expect(screen.getByTestId('contextAiIndexSpendHeadline')).toHaveTextContent('$12.50');
    });

    it('marks the cost as a lower bound when part of the tokens are unpriced', () => {
      mockSpend(spendResponse({ ai_index: totals(1, { unpriced: 400 }) }));

      renderPanel();

      expect(screen.getByTestId('contextAiIndexSpendHeadline')).toHaveTextContent('At least $1.00');
    });

    it('falls back to the token total when prices are unavailable', () => {
      mockSpend(spendResponse({ pricing: { source: 'unavailable' } }));

      renderPanel();

      expect(screen.getByTestId('contextAiIndexSpendPricesUnavailable')).toBeInTheDocument();
      const headline = screen.getByTestId('contextAiIndexSpendHeadline');
      expect(headline).toHaveTextContent('15K tokens');
      expect(headline).not.toHaveTextContent('$');
    });

    it('falls back to the token total when no token could be priced', () => {
      mockSpend(spendResponse({ ai_index: totals(0, { unpriced: 15_000 }) }));

      renderPanel();

      const headline = screen.getByTestId('contextAiIndexSpendHeadline');
      expect(headline).toHaveTextContent('15K tokens');
      expect(headline).not.toHaveTextContent('at least');
      expect(headline).not.toHaveTextContent('$');
    });
  });

  describe('tokens and notes', () => {
    it('shows the cached tokens as part of the input, with no additive total', () => {
      mockSpend(
        spendResponse({
          ai_index: {
            cost_usd: 1,
            unpriced_tokens: 0,
            tokens: { input_tokens: 1200, output_tokens: 300, cached_tokens: 500 },
          },
        })
      );

      renderPanel();

      expect(screen.getByTestId('contextAiIndexSpendTokens')).toHaveTextContent(
        'Input 1.2K (500 cached) · Output 300'
      );
      expect(screen.queryByText(/(^|\s)2(\.0)?K\b|2,000/)).not.toBeInTheDocument();
    });

    it('shows the unpriced share only when prices are available and some tokens are unpriced', () => {
      mockSpend(spendResponse({ ai_index: totals(1, { unpriced: 400 }) }));

      const { unmount } = renderPanel();

      expect(screen.getByTestId('contextAiIndexSpendUnpriced')).toHaveTextContent(
        '400 tokens are from models without a known price'
      );
      unmount();

      mockSpend(spendResponse({ ai_index: totals(1) }));
      renderPanel();

      expect(screen.queryByTestId('contextAiIndexSpendUnpriced')).not.toBeInTheDocument();
    });

    it('shows no space figure', () => {
      renderPanel();

      expect(screen.queryByText(/All AI indices in this space/)).not.toBeInTheDocument();
    });

    it('says the cost is an estimate from list prices and what is excluded', () => {
      renderPanel();

      const note = screen.getByTestId('contextAiIndexSpendEstimateNote');
      expect(note).toHaveTextContent('estimate based on list prices');
      expect(note).toHaveTextContent('Setup agent conversations and test runs are not included');
    });
  });

  describe('breakdown', () => {
    it('shows one row per workflow, with its name or else its id', () => {
      mockSpend(
        spendResponse({
          workflows: [
            workflowSpend('wf-named', totals(8)),
            workflowSpend('wf-unnamed', totals(4.5, { cached: 100 })),
          ],
        })
      );
      mockUseWorkflowNames.mockReturnValue(new Map([['wf-named', 'Nightly refresh']]));

      renderPanel();

      expect(mockUseWorkflowNames).toHaveBeenCalledWith(['wf-named', 'wf-unnamed']);
      const rows = screen.getAllByTestId('contextAiIndexSpendWorkflowRow');
      expect(rows).toHaveLength(2);
      expect(rows[0]).toHaveTextContent('Nightly refresh');
      expect(rows[0]).toHaveTextContent('$8.00');
      expect(rows[1]).toHaveTextContent('wf-unnamed');
      expect(rows[1]).toHaveTextContent('Input 12K (100 cached) · Output 3K');
      expect(screen.queryByTestId('contextAiIndexSpendWorkflowRemovedBadge')).toBeNull();
    });

    it('names a deleted workflow by the name the server returned, falling back to its id', () => {
      mockSpend(
        spendResponse({
          workflows: [
            { ...workflowSpend('wf-deleted', totals(3), true), workflow_name: 'Old nightly' },
            workflowSpend('wf-deleted-nameless', totals(2), true),
          ],
        })
      );

      renderPanel();

      const rows = screen.getAllByTestId('contextAiIndexSpendWorkflowRow');
      expect(rows[0]).toHaveTextContent('Old nightly');
      expect(rows[1]).toHaveTextContent('wf-deleted-nameless');
    });

    it('badges a removed automation', () => {
      mockSpend(spendResponse({ workflows: [workflowSpend('wf-gone', totals(3), true)] }));

      renderPanel();

      expect(screen.getByTestId('contextAiIndexSpendWorkflowRemovedBadge')).toHaveTextContent(
        'Removed'
      );
    });

    it('shows the spend of workflows the user cannot read as one row without a name lookup', () => {
      mockSpend(
        spendResponse({
          workflows: [workflowSpend('wf-named', totals(8))],
          other_workflows: { count: 2, spend: totals(4.5, { cached: 100 }) },
        })
      );

      renderPanel();

      expect(mockUseWorkflowNames).toHaveBeenCalledWith(['wf-named']);
      const other = screen.getByTestId('contextAiIndexSpendOtherWorkflowsRow');
      expect(other).toHaveTextContent('Other workflows (2)');
      expect(other).toHaveTextContent('$4.50');
      expect(other).toHaveTextContent('Input 12K (100 cached) · Output 3K');
      expect(other.querySelector('a')).toBeNull();
      expect(screen.queryByTestId('contextAiIndexSpendBreakdownEmpty')).not.toBeInTheDocument();
    });

    it('shows an empty state when no automation used tokens', () => {
      renderPanel();

      expect(screen.getByTestId('contextAiIndexSpendBreakdownEmpty')).toBeInTheDocument();
      expect(screen.queryByTestId('contextAiIndexSpendWorkflowRow')).not.toBeInTheDocument();
    });
  });

  describe('links', () => {
    const dashboardLocator = { getRedirectUrl: jest.fn() };

    beforeEach(() => {
      dashboardLocator.getRedirectUrl.mockReturnValue('/app/r?l=dashboard');
    });

    it('links to the token usage dashboard when it is readable and the locator exists', () => {
      mockGetLocator.mockReturnValue(dashboardLocator);
      mockSpend(spendResponse({ token_usage_dashboard_readable: true }));

      renderPanel();

      const link = screen.getByTestId('contextAiIndexSpendDashboardLink');
      expect(link).toHaveAttribute('href', '/app/r?l=dashboard');
      expect(link).toHaveTextContent('Token usage across Kibana');
      expect(mockGetLocator).toHaveBeenCalledWith('DASHBOARD_APP_LOCATOR');
      expect(dashboardLocator.getRedirectUrl).toHaveBeenCalledWith({
        dashboardId: 'kibana-inference-token-usage',
      });
    });

    it('hides the dashboard link when the dashboard is not readable', () => {
      mockGetLocator.mockReturnValue(dashboardLocator);

      renderPanel();

      expect(screen.queryByTestId('contextAiIndexSpendDashboardLink')).not.toBeInTheDocument();
    });

    it('hides the dashboard link when the locator is not registered', () => {
      mockSpend(spendResponse({ token_usage_dashboard_readable: true }));

      renderPanel();

      expect(screen.queryByTestId('contextAiIndexSpendDashboardLink')).not.toBeInTheDocument();
    });

    it('shows the billing link when the cloud plugin provides a billing url', () => {
      mockUseCloudBillingUrl.mockReturnValue('https://cloud.elastic.co/billing');

      renderPanel();

      expect(screen.getByTestId('contextAiIndexSpendBillingLink')).toHaveAttribute(
        'href',
        'https://cloud.elastic.co/billing'
      );
    });

    it('hides the billing link without a billing url', () => {
      renderPanel();

      expect(screen.queryByTestId('contextAiIndexSpendBillingLink')).not.toBeInTheDocument();
    });
  });

  it('shows a skeleton while loading', () => {
    mockUseAiIndexSpend.mockReturnValue({ spend: undefined, isLoading: true, error: undefined });

    renderPanel();

    expect(screen.getByTestId('contextAiIndexSpendLoading')).toBeInTheDocument();
  });

  it('reports spend that could not be loaded', () => {
    mockUseAiIndexSpend.mockReturnValue({
      spend: undefined,
      isLoading: false,
      error: new Error('Forbidden'),
    });

    renderPanel();

    expect(screen.getByTestId('contextAiIndexSpendError')).toHaveTextContent('Forbidden');
  });
});

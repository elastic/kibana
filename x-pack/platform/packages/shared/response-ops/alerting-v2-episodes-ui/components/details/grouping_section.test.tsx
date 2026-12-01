/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { ALERT_EPISODE_STATUS } from '@kbn/alerting-v2-schemas';
import type { RuleResponse } from '@kbn/alerting-v2-schemas';
import { runEsqlAsyncSearch } from '../../utils/run_esql_async_search';
import {
  createMockServices,
  createQueryClientWrapper,
  createTestQueryClient,
} from '../../hooks/test_utils';
import { AlertEpisodeGroupingSection } from './grouping_section';

jest.mock('../../utils/run_esql_async_search');

const runEsqlAsyncSearchMock = jest.mocked(runEsqlAsyncSearch);

const mockHttp = httpServiceMock.createStartContract();
const mockServices = createMockServices({ http: mockHttp });

const mockRule = {
  id: 'rule-1',
  metadata: { name: 'My rule' },
  grouping: { fields: ['service.name', 'host.name'] },
} as unknown as RuleResponse;

/** Episode row carrying grouping values in `episode_data`. */
const mockEpisodeSearchResult = (
  episodeData: Record<string, unknown> | null,
  reason: string | null = null
) => ({
  columns: [
    { name: '@timestamp', type: 'date' },
    { name: 'episode.status', type: 'keyword' },
    { name: 'rule.id', type: 'keyword' },
    { name: 'group_hash', type: 'keyword' },
    { name: 'episode_data', type: 'keyword' },
    { name: 'reason', type: 'keyword' },
  ],
  values: [
    [
      '2024-01-01T00:00:00.000Z',
      ALERT_EPISODE_STATUS.ACTIVE,
      'rule-1',
      'gh-1',
      episodeData === null ? null : JSON.stringify(episodeData),
      reason,
    ],
  ],
});

const queryClient = createTestQueryClient();
const wrapper = createQueryClientWrapper(queryClient);

const renderSection = () =>
  render(
    <I18nProvider>
      <AlertEpisodeGroupingSection episodeId="ep-1" services={mockServices} />
    </I18nProvider>,
    { wrapper }
  );

/**
 * The section is hidden both while loading and when there is nothing to show, so an absence
 * assertion only means something once the queries have resolved or rejected.
 */
const waitForQueriesToSettle = async () => {
  await waitFor(() => expect(mockHttp.get).toHaveBeenCalled());
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
};

describe('AlertEpisodeGroupingSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    queryClient.clear();
  });

  it('renders the grouping badges in a bordered panel', async () => {
    runEsqlAsyncSearchMock.mockResolvedValue(
      mockEpisodeSearchResult({ 'service.name': 'checkout', 'host.name': 'host-a' })
    );
    mockHttp.get.mockResolvedValueOnce(mockRule);

    renderSection();

    await waitFor(() =>
      expect(screen.getByTestId('alertingV2EpisodeGroupingSection')).toBeInTheDocument()
    );

    expect(screen.getByTestId('alertingV2EpisodeGroupingSectionTags')).toBeInTheDocument();
    expect(screen.getByText('Grouping')).toBeInTheDocument();
  });

  it('scales the title down when compressed', async () => {
    runEsqlAsyncSearchMock.mockResolvedValue(
      mockEpisodeSearchResult({ 'service.name': 'checkout' })
    );
    mockHttp.get.mockResolvedValue(mockRule);

    const { unmount } = renderSection();
    await waitFor(() =>
      expect(screen.getByTestId('alertingV2EpisodeGroupingSection')).toBeInTheDocument()
    );
    const normalTitle = screen.getByText('Grouping').className;
    unmount();
    queryClient.clear();

    render(
      <I18nProvider>
        <AlertEpisodeGroupingSection episodeId="ep-1" services={mockServices} compressed />
      </I18nProvider>,
      { wrapper }
    );
    await waitFor(() =>
      expect(screen.getByTestId('alertingV2EpisodeGroupingSection')).toBeInTheDocument()
    );

    // EuiTitle encodes its size in the emotion class, so compressed must differ.
    expect(screen.getByText('Grouping').className).not.toBe(normalTitle);
  });

  it('renders a loading panel while the episode is loading', () => {
    runEsqlAsyncSearchMock.mockImplementation(() => new Promise(() => {}));

    renderSection();

    expect(screen.getByTestId('alertingV2EpisodeGroupingSectionLoading')).toBeInTheDocument();
  });

  it('keeps the loading panel while the rule is loading', async () => {
    runEsqlAsyncSearchMock.mockResolvedValue(
      mockEpisodeSearchResult({ 'service.name': 'checkout' })
    );
    mockHttp.get.mockImplementation(() => new Promise(() => {}));

    renderSection();

    await waitFor(() => expect(mockHttp.get).toHaveBeenCalled());
    expect(screen.getByTestId('alertingV2EpisodeGroupingSectionLoading')).toBeInTheDocument();
  });

  it('renders an error when the episode query fails', async () => {
    runEsqlAsyncSearchMock.mockRejectedValue(new Error('boom'));

    renderSection();

    await waitFor(() =>
      expect(screen.getByTestId('alertingV2EpisodeGroupingSectionError')).toBeInTheDocument()
    );
  });

  it('keeps the loading panel while the data is loading', async () => {
    runEsqlAsyncSearchMock.mockImplementation(async ({ params }) =>
      String(params.query).includes('JSON_EXTRACT')
        ? new Promise(() => {})
        : mockEpisodeSearchResult(null)
    );
    mockHttp.get.mockResolvedValue(mockRule);

    renderSection();

    await waitFor(() => expect(mockHttp.get).toHaveBeenCalled());
    expect(screen.getByTestId('alertingV2EpisodeGroupingSectionLoading')).toBeInTheDocument();
  });

  it('renders an error when the data lookup fails', async () => {
    runEsqlAsyncSearchMock.mockImplementation(async ({ params }) => {
      if (String(params.query).includes('JSON_EXTRACT')) {
        throw new Error('boom');
      }
      return mockEpisodeSearchResult(null);
    });
    mockHttp.get.mockResolvedValue(mockRule);

    renderSection();

    await waitFor(() =>
      expect(screen.getByTestId('alertingV2EpisodeGroupingSectionError')).toBeInTheDocument()
    );
  });

  it('renders nothing when no grouping field holds a value', async () => {
    runEsqlAsyncSearchMock.mockResolvedValue(mockEpisodeSearchResult(null));
    mockHttp.get.mockResolvedValueOnce(mockRule);

    renderSection();

    await waitFor(() => expect(mockHttp.get).toHaveBeenCalled());

    expect(screen.queryByTestId('alertingV2EpisodeGroupingSection')).not.toBeInTheDocument();
    expect(screen.queryByTestId('alertingV2EpisodeGroupingSectionTags')).not.toBeInTheDocument();
  });

  it('renders nothing when the rule has no grouping fields', async () => {
    runEsqlAsyncSearchMock.mockResolvedValue(
      mockEpisodeSearchResult({ 'service.name': 'checkout' })
    );
    mockHttp.get.mockResolvedValueOnce({ ...mockRule, grouping: undefined } as RuleResponse);

    renderSection();

    await waitFor(() => expect(mockHttp.get).toHaveBeenCalled());

    expect(screen.queryByTestId('alertingV2EpisodeGroupingSection')).not.toBeInTheDocument();
  });

  describe('reason', () => {
    it('renders the reason above the grouping in the same panel', async () => {
      runEsqlAsyncSearchMock.mockResolvedValue(
        mockEpisodeSearchResult({ 'service.name': 'checkout' }, 'Carrier ES-Air averaged 41.6 min')
      );
      mockHttp.get.mockResolvedValueOnce(mockRule);

      renderSection();

      const panel = await screen.findByTestId('alertingV2EpisodeGroupingSection');
      const reason = screen.getByTestId('alertingV2EpisodeGroupingSectionReason');
      const tags = screen.getByTestId('alertingV2EpisodeGroupingSectionTags');

      expect(panel).toContainElement(reason);
      expect(panel).toContainElement(tags);
      expect(reason).toHaveTextContent('Carrier ES-Air averaged 41.6 min');
      expect(screen.getByText('Reason')).toBeInTheDocument();
      expect(screen.getByText('Grouping')).toBeInTheDocument();
      expect(reason.compareDocumentPosition(tags)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('renders the reason as text, never as HTML', async () => {
      runEsqlAsyncSearchMock.mockResolvedValue(
        mockEpisodeSearchResult({ 'service.name': 'checkout' }, '<img src=x onerror=alert(1)>')
      );
      mockHttp.get.mockResolvedValueOnce(mockRule);

      renderSection();

      const reason = await screen.findByTestId('alertingV2EpisodeGroupingSectionReason');
      expect(reason).toHaveTextContent('<img src=x onerror=alert(1)>');
      expect(reason.querySelector('img')).toBeNull();
    });

    it('wraps long unbroken values', async () => {
      runEsqlAsyncSearchMock.mockResolvedValue(
        mockEpisodeSearchResult({ 'service.name': 'checkout' }, 'b'.repeat(1000))
      );
      mockHttp.get.mockResolvedValueOnce(mockRule);

      renderSection();

      expect(await screen.findByTestId('alertingV2EpisodeGroupingSectionReason')).toHaveStyleRule(
        'overflow-wrap',
        /break-word/
      );
    });

    it('renders only the reason when no grouping field holds a value', async () => {
      runEsqlAsyncSearchMock.mockResolvedValue(mockEpisodeSearchResult(null, 'Some reason'));
      mockHttp.get.mockResolvedValueOnce(mockRule);

      renderSection();

      const panel = await screen.findByTestId('alertingV2EpisodeGroupingSection');
      expect(panel).toContainElement(screen.getByTestId('alertingV2EpisodeGroupingSectionReason'));
      expect(screen.queryByText('Grouping')).not.toBeInTheDocument();
      expect(screen.queryByTestId('alertingV2EpisodeGroupingSectionTags')).not.toBeInTheDocument();
    });

    it('keeps the reason when the rule is not found', async () => {
      runEsqlAsyncSearchMock.mockResolvedValue(
        mockEpisodeSearchResult({ 'service.name': 'checkout' }, 'Some reason')
      );
      mockHttp.get.mockRejectedValue({
        response: { status: 404 },
        body: { code: 'RULE_NOT_FOUND', error: 'Not Found', message: 'Not Found' },
      });

      renderSection();

      expect(await screen.findByTestId('alertingV2EpisodeGroupingSectionReason')).toHaveTextContent(
        'Some reason'
      );
      expect(screen.queryByText('Grouping')).not.toBeInTheDocument();
    });

    it('keeps the reason next to the grouping error when the data lookup fails', async () => {
      runEsqlAsyncSearchMock.mockImplementation(async ({ params }) => {
        if (String(params.query).includes('JSON_EXTRACT')) {
          throw new Error('boom');
        }
        return mockEpisodeSearchResult(null, 'Some reason');
      });
      mockHttp.get.mockResolvedValue(mockRule);

      renderSection();

      const panel = await screen.findByTestId('alertingV2EpisodeGroupingSection');
      expect(panel).toContainElement(screen.getByTestId('alertingV2EpisodeGroupingSectionReason'));
      expect(panel).toContainElement(screen.getByTestId('alertingV2EpisodeGroupingSectionError'));
    });

    it('renders nothing when there is neither a reason nor a grouping', async () => {
      runEsqlAsyncSearchMock.mockResolvedValue(mockEpisodeSearchResult(null, null));
      mockHttp.get.mockResolvedValueOnce(mockRule);

      renderSection();

      await waitForQueriesToSettle();
      expect(screen.queryByTestId('alertingV2EpisodeGroupingSection')).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('alertingV2EpisodeGroupingSectionLoading')
      ).not.toBeInTheDocument();
      expect(screen.queryByTestId('alertingV2EpisodeGroupingSectionError')).not.toBeInTheDocument();
    });
  });
});

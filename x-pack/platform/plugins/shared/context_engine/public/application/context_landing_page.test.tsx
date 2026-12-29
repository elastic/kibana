/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { coreMock, scopedHistoryMock } from '@kbn/core/public/mocks';
import { contentListQueryClient } from '@kbn/content-list-provider';
import { createAppChromeMock } from './test_utils/app_chrome_mock';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { MemoryRouter } from '@kbn/shared-ux-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import type { AiIndexHttpItem } from '../../common/http_api/ai_indices';
import { ContextLandingPage } from './context_landing_page';
import { AI_INDICES_PER_PAGE } from './utils/ai_index_content_list_utils';

const buildAiIndex = (overrides: Partial<AiIndexHttpItem> = {}): AiIndexHttpItem => ({
  id: 'my-ai-index',
  managed: false,
  dest: { type: 'data_stream', value: 'ai-index-ds-my-ai-index' },
  automations: [],
  sources: [],
  traces: [],
  date_created: '2026-07-17T00:00:00.000Z',
  date_modified: '2026-07-17T00:00:00.000Z',
  ...overrides,
});

const createTestQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

const AI_INDEX_LISTING_PAGE_SIZE_KEY =
  'contentList:pageSize:context-engine-ai-indices-user-listing';

const createCore = () => {
  const core = coreMock.createStart();
  core.application.getUrlForApp.mockImplementation(
    (appId, options) => `/app/${appId}${options?.path ?? ''}`
  );
  core.uiSettings.get.mockImplementation((key: string) => {
    if (key === 'savedObjects:perPage') {
      return AI_INDICES_PER_PAGE;
    }
    return undefined;
  });
  return core;
};

const isAiIndexListGet = (call: unknown[]) => {
  const pathOrOptions = call[0];
  const path =
    typeof pathOrOptions === 'string' ? pathOrOptions : (pathOrOptions as { path: string }).path;
  return path.includes('/api/context_engine/ai_index') && !path.includes('/kis');
};

const renderWithProviders = (
  core: ReturnType<typeof createCore>,
  queryClient: QueryClient = createTestQueryClient()
) =>
  render(
    <MockAppHeaderProvider>
      <I18nProvider>
        <EuiProvider>
          <KibanaContextProvider
            services={{
              ...core,
              history: scopedHistoryMock.create(),
              appChrome: createAppChromeMock(),
            }}
          >
            <QueryClientProvider client={queryClient}>
              <MemoryRouter>
                <ContextLandingPage />
              </MemoryRouter>
            </QueryClientProvider>
          </KibanaContextProvider>
        </EuiProvider>
      </I18nProvider>
    </MockAppHeaderProvider>
  );

const mockContextEngineHttpGet = (
  core: ReturnType<typeof coreMock.createStart>,
  aiIndices: AiIndexHttpItem[],
  kiTotal = 9
) => {
  core.http.get.mockImplementation((pathOrOptions) => {
    const path = typeof pathOrOptions === 'string' ? pathOrOptions : pathOrOptions.path;

    if (path.includes('/kis')) {
      return Promise.resolve({
        kis: [],
        total: kiTotal,
        summary: { total: kiTotal, counts_by_type: [] },
      });
    }

    return Promise.resolve({ ai_indices: aiIndices });
  });
};

describe('ContextLandingPage', () => {
  beforeEach(async () => {
    localStorage.removeItem(AI_INDEX_LISTING_PAGE_SIZE_KEY);
    await contentListQueryClient.cancelQueries();
    contentListQueryClient.clear();
  });

  it('renders the onboarding panel when there are no indexes', async () => {
    const core = createCore();
    core.http.get.mockResolvedValue({ ai_indices: [] });

    renderWithProviders(core);

    expect(screen.getByTestId('contextLandingPage')).toBeInTheDocument();
    await waitFor(() => expect(core.http.get).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('content-list-emptyState')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('contextAiIndexOnboarding')).toBeInTheDocument());

    const createButtons = screen.getAllByTestId('contextCreateAiIndexButton');
    expect(createButtons).toHaveLength(1);
    expect(createButtons[0]).toHaveTextContent('Create AI Index');
  });

  it('opens and closes the create modal from the onboarding create button', async () => {
    const core = createCore();
    core.http.get.mockResolvedValue({ ai_indices: [] });

    renderWithProviders(core);

    await waitFor(() => expect(screen.getByTestId('contextAiIndexOnboarding')).toBeInTheDocument());

    expect(screen.queryByTestId('contextAiIndexNameInput')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('contextCreateAiIndexButton'));

    expect(screen.getByTestId('contextAiIndexNameInput')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('contextCreateAiIndexModalCancelButton'));

    await waitFor(() =>
      expect(screen.queryByTestId('contextAiIndexNameInput')).not.toBeInTheDocument()
    );
  });

  it('opens the create modal from the header create button when indexes exist', async () => {
    const core = createCore();
    core.http.get.mockResolvedValue({
      ai_indices: [buildAiIndex({ id: 'first' })],
    });

    renderWithProviders(core);

    await screen.findAllByTestId('contextAiIndexCard');

    expect(screen.queryByTestId('contextAiIndexNameInput')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('contextCreateAiIndexButton'));

    expect(screen.getByTestId('contextAiIndexNameInput')).toBeInTheDocument();
  });

  it('refetches the app list query after creating a custom index from the modal', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    const core = createCore();
    core.http.post.mockResolvedValue({});
    mockContextEngineHttpGet(core, [buildAiIndex({ id: 'elastic', managed: true })]);

    renderWithProviders(core, queryClient);

    await screen.findByTestId('contextAiIndexOnboarding');

    const listGetsBeforeCreate = core.http.get.mock.calls.filter(isAiIndexListGet).length;

    fireEvent.click(screen.getByTestId('contextCreateAiIndexButton'));
    fireEvent.change(screen.getByTestId('contextAiIndexNameInput'), {
      target: { value: 'support-ticket-triage' },
    });
    fireEvent.click(screen.getByTestId('contextCreateAiIndexModalConfirmButton'));

    await waitFor(() => {
      expect(core.http.get.mock.calls.filter(isAiIndexListGet).length).toBeGreaterThan(
        listGetsBeforeCreate
      );
    });
  });

  it('renders exactly one create button in the page header when indexes exist', async () => {
    const core = createCore();
    core.http.get.mockResolvedValue({
      ai_indices: [buildAiIndex({ id: 'first' })],
    });

    renderWithProviders(core);

    await screen.findAllByTestId('contextAiIndexCard');

    await waitFor(() => {
      expect(screen.getAllByTestId('contextCreateAiIndexButton')).toHaveLength(1);
    });
    expect(screen.queryByTestId('contextAiIndexOnboarding')).not.toBeInTheDocument();
  });

  it('renders skeleton cards while the list API is loading', () => {
    const core = createCore();
    core.http.get.mockReturnValue(new Promise(() => {}));

    renderWithProviders(core);

    expect(screen.getAllByTestId('contextAiIndexCardSkeleton')).toHaveLength(3);
    expect(screen.queryByTestId('contextAiIndexCard')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextCreateAiIndexButton')).toBeInTheDocument();
  });

  it('renders a card per AI index returned by the list API and links to its detail page', async () => {
    const core = createCore();
    core.http.get.mockResolvedValue({
      ai_indices: [
        buildAiIndex({
          id: 'first',
          sources: [
            { type: 'esql', value: 'FROM a' },
            { type: 'esql', value: 'FROM b' },
          ],
          automations: [{ type: 'workflow', value: 'nightly' }],
        }),
        buildAiIndex({ id: 'second' }),
      ],
    });

    renderWithProviders(core);

    const cards = await screen.findAllByTestId('contextAiIndexCard');
    expect(cards).toHaveLength(2);

    const firstLink = screen.getByRole('link', { name: /first/ });
    expect(firstLink).toHaveAttribute('href', '/app/context_engine/ai_index/first');

    const [firstSources, secondSources] = screen.getAllByTestId('contextAiIndexCardSources');
    expect(firstSources).toHaveTextContent('2 sources');
    expect(secondSources).toHaveTextContent('0 sources');

    const [firstAutomations, secondAutomations] = screen.getAllByTestId(
      'contextAiIndexCardAutomations'
    );
    expect(firstAutomations).toHaveTextContent('1 automation');
    expect(secondAutomations).toHaveTextContent('0 automations');

    expect(screen.getAllByTestId('contextAiIndexCardUpdated')[0]).toHaveTextContent('Updated');
  });

  it('renders the onboarding panel when there are no AI indexes', async () => {
    const core = createCore();
    core.http.get.mockResolvedValue({ ai_indices: [] });

    renderWithProviders(core);

    await waitFor(() => expect(core.http.get).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('contextAiIndexOnboarding')).toBeInTheDocument());
    expect(screen.queryByTestId('contextAiIndexCard')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('contextCreateAiIndexButton')).toHaveLength(1);
  });

  it('renders the onboarding panel above managed indexes when no custom indexes exist', async () => {
    const core = createCore();
    mockContextEngineHttpGet(core, [buildAiIndex({ id: 'elastic', managed: true })]);

    renderWithProviders(core);

    expect(await screen.findByTestId('contextAiIndexOnboarding')).toBeInTheDocument();
    expect(await screen.findByTestId('contextAiIndexManagedRow')).toBeInTheDocument();
    expect(screen.queryByTestId('contextAiIndexCard')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextAiIndexList-searchBox')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('contextCreateAiIndexButton')).toHaveLength(1);
  });

  it('renders an error prompt when the list API fails', async () => {
    const core = createCore();
    core.http.get.mockRejectedValue(new Error('Boom'));

    renderWithProviders(core);

    expect(await screen.findByTestId('contextAiIndexCardsError')).toBeInTheDocument();
    expect(screen.getByText('Boom')).toBeInTheDocument();
    expect(screen.getByTestId('contextCreateAiIndexButton')).toBeInTheDocument();
  });

  it('marks managed AI indexes as owned by Elastic instead of showing a modified date', async () => {
    const core = createCore();
    mockContextEngineHttpGet(core, [buildAiIndex({ id: 'elastic', managed: true })]);

    renderWithProviders(core);

    expect(await screen.findByTestId('contextAiIndexManagedRowManaged')).toHaveTextContent(
      'Managed'
    );
    expect(screen.queryByTestId('contextAiIndexManagedRowIntegratedVia')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextAiIndexCardUpdated')).not.toBeInTheDocument();
  });

  it('hides the search and filters until at least one AI index exists', async () => {
    const core = createCore();
    core.http.get.mockResolvedValue({ ai_indices: [] });

    renderWithProviders(core);

    await waitFor(() => expect(core.http.get).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('contextAiIndexOnboarding')).toBeInTheDocument());
    expect(screen.queryByTestId('contextAiIndexList-searchBox')).not.toBeInTheDocument();
  });

  describe('search and filters', () => {
    const renderWithAiIndexes = async () => {
      const core = createCore();
      core.http.get.mockResolvedValue({
        ai_indices: [
          buildAiIndex({ id: 'support-tickets', description: 'Escalation playbooks' }),
          buildAiIndex({ id: 'elastic', managed: true }),
          buildAiIndex({
            id: 'logs-index',
            dest: { type: 'index', value: 'logs-custom-index' },
          }),
        ],
      });

      renderWithProviders(core);
      await screen.findAllByTestId('contextAiIndexCard');
    };

    const cardTitles = () =>
      screen.getAllByTestId('contextAiIndexCard').map((card) => card.textContent);

    it('narrows the cards to the ones matching the search term', async () => {
      await renderWithAiIndexes();

      fireEvent.change(screen.getByTestId('contextAiIndexList-searchBox'), {
        target: { value: 'escalation' },
      });

      await waitFor(() => expect(cardTitles()).toHaveLength(1));
      expect(cardTitles()[0]).toContain('support-tickets');
      expect(screen.getByTestId('contextAiIndexListCount')).toHaveTextContent('1 AI Index');
    });

    it('adds the managed AI indexes to the cards when the show managed switch is on', async () => {
      await renderWithAiIndexes();

      expect(cardTitles()).toHaveLength(2);
      expect(cardTitles().join()).not.toContain('elastic');

      fireEvent.click(screen.getByTestId('contextAiIndexListShowManagedSwitch'));

      await waitFor(() => expect(cardTitles()).toHaveLength(3));
      expect(cardTitles().join()).toContain('elastic');
    });

    it('narrows to the intersection when search and the show managed switch are combined', async () => {
      await renderWithAiIndexes();

      fireEvent.click(screen.getByTestId('contextAiIndexListShowManagedSwitch'));
      await waitFor(() => expect(cardTitles()).toHaveLength(3));

      fireEvent.change(screen.getByTestId('contextAiIndexList-searchBox'), {
        target: { value: 'elastic' },
      });

      await waitFor(() => expect(cardTitles()).toHaveLength(1));
      expect(cardTitles()[0]).toContain('elastic');
    });

    it('matches the search term against the destination value', async () => {
      await renderWithAiIndexes();

      fireEvent.change(screen.getByTestId('contextAiIndexList-searchBox'), {
        target: { value: 'logs-custom-index' },
      });

      await waitFor(() => expect(cardTitles()).toHaveLength(1));
      expect(cardTitles()[0]).toContain('logs-index');
    });

    it('offers a way back when nothing matches', async () => {
      await renderWithAiIndexes();

      fireEvent.change(screen.getByTestId('contextAiIndexList-searchBox'), {
        target: { value: 'nothing-matches-this' },
      });

      expect(await screen.findByTestId('contextAiIndexCardsNoMatches')).toBeInTheDocument();
      expect(screen.queryByTestId('contextAiIndexCard')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('contextAiIndexListClearFilters'));

      await waitFor(() => expect(screen.getAllByTestId('contextAiIndexCard')).toHaveLength(2));
    });
  });

  describe('pagination', () => {
    const renderPagedAiIndexes = async (count: number) => {
      const core = createCore();
      core.http.get.mockResolvedValue({
        ai_indices: Array.from({ length: count }, (_, index) =>
          buildAiIndex({ id: `ai-index-${index}` })
        ),
      });

      renderWithProviders(core);
      await screen.findAllByTestId('contextAiIndexCard');
    };

    it(`shows at most ${AI_INDICES_PER_PAGE} cards per page`, async () => {
      await renderPagedAiIndexes(AI_INDICES_PER_PAGE + 1);

      expect(screen.getAllByTestId('contextAiIndexCard')).toHaveLength(AI_INDICES_PER_PAGE);
      expect(screen.getByTestId('contextAiIndexListCount')).toHaveTextContent(
        `${AI_INDICES_PER_PAGE + 1} AI Indexes`
      );

      fireEvent.click(screen.getByLabelText('Page 2 of 2'));

      await waitFor(() => expect(screen.getAllByTestId('contextAiIndexCard')).toHaveLength(1));
    });

    it('shows the content list footer when everything fits on one page', async () => {
      await renderPagedAiIndexes(AI_INDICES_PER_PAGE);

      expect(screen.getByTestId('contextAiIndexListFooter')).toBeInTheDocument();
      expect(screen.getByTestId('contentListFooter-pagination')).toBeInTheDocument();
    });

    it('returns to the first page when the show managed switch drops the current one', async () => {
      const core = createCore();
      core.http.get.mockResolvedValue({
        ai_indices: [
          ...Array.from({ length: AI_INDICES_PER_PAGE }, (_, index) =>
            buildAiIndex({ id: `ai-index-${index}` })
          ),
          buildAiIndex({ id: 'elastic', managed: true }),
        ],
      });

      renderWithProviders(core);
      await screen.findAllByTestId('contextAiIndexCard');

      fireEvent.click(screen.getByTestId('contextAiIndexListShowManagedSwitch'));
      await waitFor(() =>
        expect(screen.getByTestId('contextAiIndexListCount')).toHaveTextContent(
          `${AI_INDICES_PER_PAGE + 1} AI Indexes`
        )
      );

      fireEvent.click(screen.getByLabelText('Page 2 of 2'));
      await waitFor(() => expect(screen.getAllByTestId('contextAiIndexCard')).toHaveLength(1));

      fireEvent.click(screen.getByTestId('contextAiIndexListShowManagedSwitch'));

      await waitFor(() =>
        expect(screen.getAllByTestId('contextAiIndexCard')).toHaveLength(AI_INDICES_PER_PAGE)
      );
    });
  });
});

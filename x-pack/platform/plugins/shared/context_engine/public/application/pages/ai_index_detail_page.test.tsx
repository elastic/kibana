/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { MockChromeContextProvider } from '@kbn/core-chrome-browser-context-mocks';
import { coreMock, scopedHistoryMock } from '@kbn/core/public/mocks';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { createAppChromeMock } from '../test_utils/app_chrome_mock';
import { DISCOVER_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import { INDEX_MANAGEMENT_LOCATOR_ID } from '@kbn/index-management-shared-types';
import { triggersActionsUiMock } from '@kbn/triggers-actions-ui-plugin/public/mocks';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { Route, Router } from '@kbn/shared-ux-router';
import {
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { ExecutionStatus } from '@kbn/workflows';
import { createMemoryHistory } from 'history';
import React from 'react';
import type { AiIndexDreamingConfig } from '../../../common/dreaming';
import type { GetAiIndexResponse } from '../../../common/http_api/ai_indices';
import { CONTEXT_ENGINE_APP_ID, uiPrivileges } from '../../../common/features';
import { CONTEXT_ENGINE_UI_EBT } from '../../../common/telemetry';
import { AI_INDEX_CREATED_LOCATION_STATE } from '../ai_index_created_location_state';
import {
  CONTEXT_ENGINE_PATHS,
  getAiIndexDetailPath,
  getAiIndexKnowledgeDocumentsPath,
  getAiIndexAutomationsPath,
  getAiIndexSettingsPath,
  getAiIndexSourcesPath,
} from '../paths';
import { CONTEXT_ENGINE_BACK_BUTTON_TEST_SUBJ } from '../layout/context_engine_page_header';
import { AiIndexDetailPage } from './ai_index_detail_page';
import { SETUP_WIZARD_STORAGE_KEY } from '../utils/setup_wizard_storage';
import { SETUP_WIZARD_STEPS } from '../components/ai_index_detail/setup_wizard';
import { RECENT_KNOWLEDGE_DOCUMENTS_QUERY } from '../components/ai_index_detail';
import { useMemoryEnabled } from '../hooks/use_memory_enabled';
import { useAiIndexDreaming } from '../hooks/use_ai_index_dreaming';
import type { LatestWorkflowExecution } from '../hooks/use_latest_workflow_execution';

const AI_INDEX_DETAIL_ROUTE_PATHS = [
  CONTEXT_ENGINE_PATHS.detail,
  CONTEXT_ENGINE_PATHS.detailSources,
  CONTEXT_ENGINE_PATHS.detailKnowledgeDocuments,
  CONTEXT_ENGINE_PATHS.detailReviewItems,
  CONTEXT_ENGINE_PATHS.detailSettings,
] as const;

jest.mock('@kbn/esql/public', () => ({
  ESQLLangEditor: ({
    query,
    onTextLangQueryChange,
  }: {
    query: { esql: string };
    onTextLangQueryChange: (query: { esql: string }) => void;
  }) => (
    <textarea
      data-test-subj="mockEsqlEditor"
      value={query.esql}
      onChange={(event) => onTextLangQueryChange({ esql: event.target.value })}
    />
  ),
}));

jest.mock('../hooks/use_data_connectors', () => ({
  useDataConnectors: () => ({
    connectors: [],
    connectorNameById: new Map(),
    connectorActionTypeById: new Map(),
    connectorTypeNameById: new Map(),
    isLoading: false,
  }),
}));

const mockMgetWorkflows = jest.fn();
const mockCreateWorkflow = jest.fn();
const mockGetWorkflowExecutions = jest.fn();

jest.mock('@kbn/workflows-ui', () => ({
  useWorkflowsApi: () => ({
    mgetWorkflows: mockMgetWorkflows,
    getWorkflowExecutions: mockGetWorkflowExecutions,
    createWorkflow: mockCreateWorkflow,
  }),
  useWorkflowsCapabilities: () => ({
    canExecuteWorkflow: true,
  }),
  useRunWorkflow: () => ({
    mutate: jest.fn(),
    isLoading: false,
  }),
  RunWorkflowInputsModal: () => null,
  requiresUserSuppliedInputs: () => false,
}));

const mockUseListKi = jest.fn();

jest.mock('../hooks/use_ki_histogram', () => ({
  useKiHistogram: () => ({ buckets: [], isLoading: true, error: undefined }),
}));

jest.mock('../hooks/use_list_ki', () => ({
  useListKi: (...args: unknown[]) => mockUseListKi(...args),
}));

// The page count reads the type counts; the fixtures below drive it through the same mock.
jest.mock('../hooks/use_knowledge_documents_count', () => ({
  useKnowledgeDocumentsCount: (aiIndexId: string) => {
    const result = mockUseListKi({ aiIndexId, purpose: 'count' });
    return {
      total: result.total,
      isLoading: result.isLoading || (result.isPreviousData === true && !result.error),
      error: result.error,
      refetch: result.refetch,
    };
  },
}));

const defaultListKiMock = {
  kis: [],
  // Without relationships; the summary counts every type.
  total: 20,
  summary: {
    total: 25,
    countsByType: [
      { type: 'index_metadata', count: 10 },
      { type: 'document', count: 8 },
      { type: 'detection', count: 7 },
    ],
  },
  isLoading: false,
  isFetching: false,
  error: undefined,
  refetch: jest.fn(),
};

const mockRefetchSessionMemory = jest.fn();
const sessionMemoryResult = (overrides: Record<string, unknown> = {}) => ({
  exists: true,
  isLoading: false,
  isError: false,
  refetch: mockRefetchSessionMemory,
  ...overrides,
});
const mockUseSessionMemoryExists = jest.fn();
jest.mock('../hooks/use_session_memory_exists', () => ({
  useSessionMemoryExists: (...args: unknown[]) => mockUseSessionMemoryExists(...args),
}));

jest.mock('../hooks/use_memory_enabled', () => ({
  useMemoryEnabled: jest.fn(() => true),
}));

const mockUseSetupPoll = jest.fn();
jest.mock('../hooks/use_setup_poll', () => ({
  useSetupPoll: (...args: unknown[]) => mockUseSetupPoll(...args),
}));

const mockUseReviewItems = jest.fn();
jest.mock('../hooks/use_review_items', () => ({
  useReviewItems: (...args: unknown[]) => mockUseReviewItems(...args),
}));

jest.mock('../hooks/use_ai_index_dreaming', () => ({
  useAiIndexDreaming: jest.fn(),
}));

jest.mock('../hooks/use_dreaming_templates', () => ({
  useDreamingTemplates: jest.fn(() => ({ templates: [], isLoading: false, error: undefined })),
}));

jest.mock('../hooks/use_ki_type_counts', () => ({
  useKiTypeCounts: jest.fn(() => ({ data: undefined })),
}));

jest.mock('../hooks/use_run_settings', () => ({
  useRunSettings: jest.fn(() => ({ runSettings: undefined, isLoading: false, isError: false })),
}));

const mockDefaultLatestWorkflowExecution = (): LatestWorkflowExecution => ({
  executions: undefined,
  unavailableWorkflowIds: [],
  isRunning: false,
  activeExecutionId: undefined,
  activeWorkflowId: undefined,
  isError: false,
  isLoading: false,
});

jest.mock('../hooks/use_latest_workflow_execution', () => ({
  ...jest.requireActual('../hooks/use_latest_workflow_execution'),
  useLatestWorkflowExecution: jest.fn(() => mockDefaultLatestWorkflowExecution()),
}));

jest.mock('../hooks/use_agent_builder_agents', () => ({
  useAgentBuilderAgents: () => ({
    agents: [{ id: 'agent-1', name: 'Loyalty Support Agent' }],
    isLoading: false,
    error: undefined,
  }),
}));

const mockUseMemoryEnabled = jest.mocked(useMemoryEnabled);
const mockUseAiIndexDreaming = jest.mocked(useAiIndexDreaming);
const preferenceDreaming = { enabled: true, facts: [{ type: 'preference' }] };

const noSpendYet = () => ({
  spend: undefined,
  isLoading: true,
  error: undefined,
});
const zeroSpend = {
  tokens: { input_tokens: 0, output_tokens: 0, cached_tokens: 0 },
  cost_usd: 0,
  unpriced_tokens: 0,
};
const retainedSpendResult = {
  spend: {
    ai_index_id: 'placeholder',
    period: {
      start: '2026-12-01T00:00:00.000Z',
      end: '2027-01-01T00:00:00.000Z',
    },
    pricing: { source: 'elastic_price_catalog' },
    ai_index: {
      ...zeroSpend,
      tokens: { ...zeroSpend.tokens, input_tokens: 10 },
    },
    workflows: [
      {
        workflow_id: 'wf-gone',
        removed: true,
        spend: {
          ...zeroSpend,
          tokens: { ...zeroSpend.tokens, input_tokens: 10 },
        },
      },
    ],
    token_usage_dashboard_readable: false,
  },
  isLoading: false,
  error: undefined,
};
const mockUseAiIndexSpend = jest.fn(
  (_aiIndexId?: string, _options?: { enabled?: boolean }): ReturnType<typeof noSpendYet> =>
    noSpendYet()
);
jest.mock('../hooks/use_ai_index_spend', () => ({
  useAiIndexSpend: (aiIndexId?: string, options?: { enabled?: boolean }) =>
    mockUseAiIndexSpend(aiIndexId, options),
}));

const aiIndex: GetAiIndexResponse = {
  id: 'my-ai-index',
  managed: false,
  dest: { type: 'data_stream', value: 'ai-index-ds-my-ai-index' },
  automations: [],
  sources: [{ type: 'esql', value: 'FROM My view' }],
  traces: [],
  date_created: '2026-01-01T00:00:00.000Z',
  date_modified: '2026-01-01T00:00:00.000Z',
};

const createServices = () => {
  const services = {
    ...coreMock.createStart(),
    data: dataPluginMock.createStartContract(),
    share: sharePluginMock.createStartContract(),
    history: scopedHistoryMock.create(),
    appChrome: createAppChromeMock(),
  };
  services.application.getUrlForApp.mockImplementation(
    (appId, options) => `/app/${appId}${options?.path ?? ''}`
  );
  services.application.capabilities = {
    ...services.application.capabilities,
    contextEngine: { show: true, [uiPrivileges.write]: true },
    workflowsManagement: {
      ...services.application.capabilities.workflowsManagement,
      createWorkflow: true,
    },
  };
  return services;
};

const renderWithProviders = (
  services: ReturnType<typeof createServices>,
  locationState?: typeof AI_INDEX_CREATED_LOCATION_STATE,
  pathname: string = getAiIndexDetailPath(aiIndex.id)
) => {
  const discoverLocator = sharePluginMock.createLocator();
  discoverLocator.getRedirectUrl.mockReturnValue('/app/discover');

  const indexManagementLocator = sharePluginMock.createLocator();
  indexManagementLocator.getUrl.mockResolvedValue(
    '/app/management/data/index_management/indices/index_details?indexName=ai-index-ds-my-ai-index'
  );

  jest.spyOn(services.share.url.locators, 'get').mockImplementation((locatorId: string) => {
    if (locatorId === DISCOVER_APP_LOCATOR) {
      return discoverLocator;
    }
    if (locatorId === INDEX_MANAGEMENT_LOCATOR_ID) {
      return indexManagementLocator;
    }
    return undefined;
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const history = createMemoryHistory({
    initialEntries: [
      {
        pathname,
        ...(locationState ? { state: locationState } : {}),
      },
    ],
  });
  services.application.navigateToApp.mockImplementation(async (_appId, options) => {
    history.push(options?.path ?? '');
  });
  return render(
    <MockChromeContextProvider chrome={services.chrome}>
      <I18nProvider>
        <EuiProvider>
          <KibanaContextProvider
            services={{
              ...services,
              triggersActionsUi: triggersActionsUiMock.createStart(),
            }}
          >
            <QueryClientProvider client={queryClient}>
              <Router history={history}>
                <Route path={AI_INDEX_DETAIL_ROUTE_PATHS} exact component={AiIndexDetailPage} />
              </Router>
            </QueryClientProvider>
          </KibanaContextProvider>
        </EuiProvider>
      </I18nProvider>
    </MockChromeContextProvider>
  );
};

const closeSetupWizard = (aiIndexId = 'my-ai-index') => {
  window.localStorage.setItem(
    SETUP_WIZARD_STORAGE_KEY,
    JSON.stringify({ [`/${aiIndexId}`]: 'closed' })
  );
};

const waitForAiIndexDetailLoaded = async () => {
  await screen.findByTestId(APP_HEADER_TEST_SUBJECTS.title);
};

const openSourcesTab = async () => {
  fireEvent.click(await screen.findByTestId('contextAiIndexDetailTab-sources'));
  return screen.findByTestId('contextSourcesPanel');
};

const addEsqlSourceViaPanel = async (query: string) => {
  fireEvent.click(await screen.findByTestId('contextAddElasticsearchDataCard'));
  await screen.findByTestId('contextAddElasticsearchDataPanel');
  fireEvent.click(screen.getByTestId('contextToggleEsqlModeButton'));
  const editor = await screen.findByTestId('mockEsqlEditor');
  fireEvent.change(editor, { target: { value: query } });
  fireEvent.click(screen.getByTestId('contextAddSourcesConfirmButton'));
};

const confirmAutomationDelete = async () => {
  const modal = await screen.findByTestId('contextAutomationDeleteConfirmModal');
  fireEvent.click(within(modal).getByRole('button', { name: 'Remove' }));
};

const removeAutomationFromRow = async (rowIndex: number) => {
  const actionButtons = await screen.findAllByTestId('contextAutomationRowActionsButton');
  fireEvent.click(actionButtons[rowIndex]);
  fireEvent.click(await screen.findByTestId('contextRemoveAutomationButton'));
  await confirmAutomationDelete();
};

describe('AiIndexDetailPage', () => {
  // jsdom has no scrollIntoView. Links to `#automations` scroll to the Automations panel.
  const scrollIntoView = jest.fn();

  beforeEach(() => {
    Element.prototype.scrollIntoView = scrollIntoView;
    mockMgetWorkflows.mockResolvedValue([]);
    mockCreateWorkflow.mockResolvedValue({ id: 'wf-created' });
    mockGetWorkflowExecutions.mockResolvedValue({ results: [] });
    mockUseListKi.mockImplementation(() => defaultListKiMock);
    mockUseSessionMemoryExists.mockImplementation(() => sessionMemoryResult());
    mockUseMemoryEnabled.mockReturnValue(true);
    mockUseReviewItems.mockReturnValue({ items: [], total: 0, isLoading: false });
    mockUseAiIndexDreaming.mockReturnValue({
      dreaming: undefined,
      workflowIds: [],
      isLoading: false,
      isError: false,
    });
    // Most tests are about the normal Overview, so the setup wizard starts closed.
    closeSetupWizard();
  });

  afterEach(() => {
    jest.clearAllMocks();
    mockUseAiIndexSpend.mockImplementation(noSpendYet);
    mockUseListKi.mockImplementation(() => defaultListKiMock);
    window.localStorage.clear();
  });

  describe('spend query', () => {
    it('runs on the Settings tab and not on the Overview or Sources tab', async () => {
      const services = createServices();
      services.http.get.mockResolvedValue(aiIndex);

      renderWithProviders(services, undefined, getAiIndexSettingsPath(aiIndex.id));
      await screen.findByTestId('contextAiIndexSettingsTab');
      await waitFor(() =>
        expect(mockUseAiIndexSpend).toHaveBeenCalledWith(aiIndex.id, {
          enabled: true,
        })
      );

      const notEnabledOn = async (path?: string, readyTestId?: string) => {
        cleanup();
        mockUseAiIndexSpend.mockClear();
        renderWithProviders(services, undefined, path);
        if (readyTestId) {
          await screen.findByTestId(readyTestId);
        }
        await waitFor(() =>
          expect(mockUseAiIndexSpend).toHaveBeenCalledWith(aiIndex.id, {
            enabled: false,
          })
        );
        // A call with a loaded index id enables the query unless it explicitly passes enabled: false.
        const enabledCalls = mockUseAiIndexSpend.mock.calls.filter(
          ([id, options]) => id === aiIndex.id && options?.enabled !== false
        );
        expect(enabledCalls).toEqual([]);
      };

      await notEnabledOn(undefined, 'contextOverviewStatCards');
      await notEnabledOn(getAiIndexSourcesPath(aiIndex.id));
    });

    it('shows the spend panel on the Settings tab and not on the Overview', async () => {
      const services = createServices();
      services.http.get.mockResolvedValue(aiIndex);
      mockUseAiIndexSpend.mockReturnValue(retainedSpendResult as never);

      renderWithProviders(services);
      await screen.findByTestId('contextOverviewStatCards');
      expect(screen.queryByTestId('contextAiIndexSpendPanel')).not.toBeInTheDocument();
      cleanup();

      renderWithProviders(services, undefined, getAiIndexSettingsPath(aiIndex.id));
      expect(await screen.findByTestId('contextAiIndexSpendPanel')).toBeInTheDocument();
    });
  });

  describe('setup wizard', () => {
    beforeEach(() => {
      window.localStorage.clear();
    });

    it('shows the setup wizard on the Overview while setup is not done', async () => {
      const services = createServices();
      services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });

      renderWithProviders(services);

      expect(await screen.findByTestId('contextSetupWizard')).toBeInTheDocument();
      expect(screen.queryByTestId('contextOverviewStatCards')).not.toBeInTheDocument();
      // Nothing is set up, so the wizard opens on its first step.
      expect(
        screen.getByTestId(`contextSetupWizardPanel-${SETUP_WIZARD_STEPS[0].id}`)
      ).toBeInTheDocument();
    });

    it('shows the spinner, not the Overview skeleton, while the AI index loads', async () => {
      const services = createServices();
      let resolveAiIndexGet: (value: GetAiIndexResponse) => void = () => {};
      services.http.get.mockImplementation(
        () =>
          new Promise<GetAiIndexResponse>((resolve) => {
            resolveAiIndexGet = resolve;
          })
      );

      renderWithProviders(services);

      expect(await screen.findByTestId('contextAiIndexOverviewLoading')).toBeInTheDocument();
      expect(screen.queryByTestId('contextOverviewStatCards')).not.toBeInTheDocument();

      resolveAiIndexGet({ ...aiIndex, sources: [] });

      expect(await screen.findByTestId('contextSetupWizard')).toBeInTheDocument();
      expect(screen.queryByTestId('contextAiIndexOverviewLoading')).not.toBeInTheDocument();
    });

    it('shows the Overview after loading when the AI index is managed', async () => {
      const services = createServices();
      services.http.get.mockResolvedValue({
        ...aiIndex,
        managed: true,
        sources: [],
      });

      renderWithProviders(services);

      expect(await screen.findByTestId('contextOverviewStatCards')).toBeInTheDocument();
      expect(screen.queryByTestId('contextSetupWizard')).not.toBeInTheDocument();
    });

    it('opens the step saved in local storage after a refresh', async () => {
      const { id: lastStepId } = SETUP_WIZARD_STEPS[SETUP_WIZARD_STEPS.length - 1];
      window.localStorage.setItem(
        SETUP_WIZARD_STORAGE_KEY,
        JSON.stringify({ '/my-ai-index': lastStepId })
      );
      const services = createServices();
      services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });

      renderWithProviders(services);

      expect(
        await screen.findByTestId(`contextSetupWizardPanel-${lastStepId}`)
      ).toBeInTheDocument();
    });

    it('shows the normal Overview after Exit setup and remembers it', async () => {
      const services = createServices();
      services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });

      renderWithProviders(services);
      fireEvent.click(await screen.findByTestId('contextSetupWizardExit'));

      await waitFor(() =>
        expect(screen.queryByTestId('contextSetupWizard')).not.toBeInTheDocument()
      );
      expect(JSON.parse(window.localStorage.getItem(SETUP_WIZARD_STORAGE_KEY) ?? '')).toEqual({
        '/my-ai-index': 'closed',
      });
    });

    it('shows the wizard instead of the AI index created callout', async () => {
      const services = createServices();
      services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });

      renderWithProviders(services, AI_INDEX_CREATED_LOCATION_STATE);
      fireEvent.click(await screen.findByTestId('contextSetupWizardExit'));

      await waitFor(() =>
        expect(screen.queryByTestId('contextSetupWizard')).not.toBeInTheDocument()
      );
      expect(screen.queryByTestId('contextAiIndexCreatedCallout')).not.toBeInTheDocument();
    });

    it('opens the saved step again after a visit to another tab', async () => {
      const services = createServices();
      services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });

      const { id: lastStepId } = SETUP_WIZARD_STEPS[SETUP_WIZARD_STEPS.length - 1];

      renderWithProviders(services);
      fireEvent.click(await screen.findByTestId(`contextSetupWizardStep-${lastStepId}`));
      expect(
        await screen.findByTestId(`contextSetupWizardPanel-${lastStepId}`)
      ).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('contextAiIndexDetailTab-settings'));
      await waitFor(() =>
        expect(screen.queryByTestId('contextSetupWizard')).not.toBeInTheDocument()
      );
      fireEvent.click(screen.getByTestId('contextAiIndexDetailTab-overview'));

      expect(
        await screen.findByTestId(`contextSetupWizardPanel-${lastStepId}`)
      ).toBeInTheDocument();
    });

    it('shows the normal Overview when the memory check fails', async () => {
      mockUseSessionMemoryExists.mockImplementation(() =>
        sessionMemoryResult({ exists: false, isError: true })
      );
      const services = createServices();
      services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });

      renderWithProviders(services);
      await waitForAiIndexDetailLoaded();

      await waitFor(() =>
        expect(screen.queryByTestId('contextAiIndexOverviewLoading')).not.toBeInTheDocument()
      );
      expect(screen.queryByTestId('contextSetupWizard')).not.toBeInTheDocument();
    });

    it('never shows the setup wizard for a managed AI index', async () => {
      const services = createServices();
      services.http.get.mockResolvedValue({
        ...aiIndex,
        managed: true,
        sources: [],
      });

      renderWithProviders(services);
      await waitForAiIndexDetailLoaded();

      await waitFor(() =>
        expect(screen.queryByTestId('contextAiIndexOverviewLoading')).not.toBeInTheDocument()
      );
      expect(screen.queryByTestId('contextSetupWizard')).not.toBeInTheDocument();
    });

    it('shows the normal Overview to a user who cannot write', async () => {
      const services = createServices();
      services.application.capabilities = {
        ...services.application.capabilities,
        contextEngine: { show: true, [uiPrivileges.write]: false },
      };
      services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });

      renderWithProviders(services);

      expect(await screen.findByTestId('contextOverviewStatCards')).toBeInTheDocument();
      expect(screen.queryByTestId('contextSetupWizard')).not.toBeInTheDocument();
    });
  });

  it('shows a dismissible success callout when navigated from AI index creation', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });

    renderWithProviders(services, AI_INDEX_CREATED_LOCATION_STATE);

    expect(await screen.findByTestId('contextAiIndexCreatedCallout')).toBeInTheDocument();
    expect(screen.getByText('Your AI index is ready')).toBeInTheDocument();
    expect(
      screen.getByText(
        /Add sources to build agent context from your data, or use it to store agent memory/i
      )
    ).toBeInTheDocument();
    expect(screen.getByTestId('contextAiIndexCreatedCalloutDocumentationLink')).toHaveAttribute(
      'href',
      services.docLinks.links.contextEngine.overview
    );

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss AI index created message' }));

    expect(screen.queryByTestId('contextAiIndexCreatedCallout')).not.toBeInTheDocument();
  });

  it('hides memory wording when the global memory setting is disabled', async () => {
    mockUseMemoryEnabled.mockReturnValue(false);
    const services = createServices();
    services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });

    renderWithProviders(services, AI_INDEX_CREATED_LOCATION_STATE);

    const callout = await screen.findByTestId('contextAiIndexCreatedCallout');
    expect(callout).toHaveTextContent('Add sources to build agent context from your data.');
    expect(callout).not.toHaveTextContent(/memory/i);
  });

  it('mentions memory without dreaming set up while the global memory setting is on', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });

    renderWithProviders(services, AI_INDEX_CREATED_LOCATION_STATE);

    expect(await screen.findByTestId('contextAiIndexCreatedCallout')).toHaveTextContent(
      'or use it to store agent memory'
    );
  });

  it('does not show the success callout without creation navigation state', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(screen.queryByTestId('contextAiIndexCreatedCallout')).not.toBeInTheDocument();
  });

  it('dismisses the success callout when a source is added after creation', async () => {
    const services = createServices();
    const indexWithoutSources = { ...aiIndex, sources: [] };
    const indexWithSources = {
      ...aiIndex,
      sources: [{ type: 'esql', value: 'FROM My view' }],
    };
    services.http.get
      .mockResolvedValueOnce(indexWithoutSources)
      .mockResolvedValueOnce(indexWithSources);
    services.http.put.mockResolvedValue({ status: 'updated' });

    renderWithProviders(services, AI_INDEX_CREATED_LOCATION_STATE);

    expect(await screen.findByTestId('contextAiIndexCreatedCallout')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('contextAiIndexDetailTab-sources'));
    await screen.findByTestId('contextSourcesPanel');
    await addEsqlSourceViaPanel('FROM My view');

    await waitFor(() => {
      expect(screen.queryByTestId('contextAiIndexCreatedCallout')).not.toBeInTheDocument();
    });
  });

  it('strips creation navigation state from history after showing the callout', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });
    const history = createMemoryHistory({
      initialEntries: [
        {
          pathname: getAiIndexDetailPath(aiIndex.id),
          state: AI_INDEX_CREATED_LOCATION_STATE,
        },
      ],
    });

    const discoverLocator = sharePluginMock.createLocator();
    discoverLocator.getRedirectUrl.mockReturnValue('/app/discover');

    const indexManagementLocator = sharePluginMock.createLocator();
    indexManagementLocator.getUrl.mockResolvedValue(
      '/app/management/data/index_management/indices/index_details?indexName=ai-index-ds-my-ai-index'
    );

    jest.spyOn(services.share.url.locators, 'get').mockImplementation((locatorId: string) => {
      if (locatorId === DISCOVER_APP_LOCATOR) {
        return discoverLocator;
      }
      if (locatorId === INDEX_MANAGEMENT_LOCATOR_ID) {
        return indexManagementLocator;
      }
      return undefined;
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    services.application.navigateToApp.mockImplementation(async (_appId, options) => {
      history.push(options?.path ?? '');
    });
    render(
      <MockChromeContextProvider chrome={services.chrome}>
        <I18nProvider>
          <EuiProvider>
            <KibanaContextProvider
              services={{
                ...services,
                triggersActionsUi: triggersActionsUiMock.createStart(),
              }}
            >
              <QueryClientProvider client={queryClient}>
                <Router history={history}>
                  <Route path={AI_INDEX_DETAIL_ROUTE_PATHS} exact component={AiIndexDetailPage} />
                </Router>
              </QueryClientProvider>
            </KibanaContextProvider>
          </EuiProvider>
        </I18nProvider>
      </MockChromeContextProvider>
    );

    expect(await screen.findByTestId('contextAiIndexCreatedCallout')).toBeInTheDocument();
    expect(history.location.state).toBeUndefined();
  });

  it('fetches the AI index and renders its id and sources', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);
    services.application.capabilities = {
      ...services.application.capabilities,
      discover_v2: { show: true },
    };

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();
    await openSourcesTab();

    expect(services.http.get).toHaveBeenCalledWith(
      '/api/context_engine/ai_index/my-ai-index',
      expect.objectContaining({ version: expect.any(String) })
    );
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('my-ai-index');
    expect(screen.getByTestId('contextSelectedSource-esql-0')).toHaveTextContent('FROM My view');
    expect(screen.getByTestId('contextSourceTypeBadge')).toHaveTextContent('ES|QL');
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.tabs)).toBeInTheDocument();
  });

  it('opens the dreaming settings from the Settings tab when memory is globally enabled', async () => {
    mockUseAiIndexDreaming.mockReturnValue({
      dreaming: preferenceDreaming,
      workflowIds: [],
      isLoading: false,
      isError: false,
    });
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);
    await waitForAiIndexDetailLoaded();
    fireEvent.click(await screen.findByTestId('contextAiIndexDetailTab-settings'));

    expect(await screen.findByTestId('contextAiIndexDreamingPanel')).toBeInTheDocument();
    expect(screen.getByTestId('contextDreamingConfigFact-preference')).toBeInTheDocument();
    expect(screen.getByTestId('contextAiIndexDetailTab-settings')).toHaveAttribute(
      'aria-selected',
      'true'
    );
  });

  it('opens the Settings tab from a deep link when memory is globally disabled', async () => {
    mockUseMemoryEnabled.mockReturnValue(false);
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services, undefined, `${getAiIndexDetailPath(aiIndex.id)}/settings`);
    await waitForAiIndexDetailLoaded();

    expect(await screen.findByTestId('contextAiIndexSettingsTab')).toBeInTheDocument();
    expect(screen.getByTestId('contextAiIndexDetailTab-settings')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.queryByTestId('contextAiIndexDreamingPanel')).not.toBeInTheDocument();
  });

  describe('Review items tab', () => {
    const servicesWithProposals = () => {
      const services = createServices();
      services.application.capabilities = {
        ...services.application.capabilities,
        proposals: { showProposals: true },
      };
      services.http.get.mockResolvedValue(aiIndex);
      return services;
    };

    const dreamingOf = (dreaming: AiIndexDreamingConfig | undefined, isLoading = false) =>
      mockUseAiIndexDreaming.mockReturnValue({
        dreaming,
        workflowIds: [],
        isLoading,
        isError: false,
      });

    const dreamingOn: AiIndexDreamingConfig = { enabled: true, facts: [{ type: 'preference' }] };
    const reviewItemsPath = `${getAiIndexDetailPath(aiIndex.id)}/review_items`;

    it('shows the tab, with how many review items there are, for an AI index that dreams', async () => {
      dreamingOf(dreamingOn);
      mockUseReviewItems.mockReturnValue({ items: [], total: 3, isLoading: false });

      renderWithProviders(servicesWithProposals());
      await waitForAiIndexDetailLoaded();

      const tab = screen.getByTestId('contextAiIndexDetailTab-review_items');
      expect(tab).toHaveTextContent('3');
      fireEvent.click(tab);

      expect(await screen.findByTestId('contextReviewItemsPanel')).toBeInTheDocument();
      expect(mockUseReviewItems).toHaveBeenCalledWith('my-ai-index', { enabled: true });
    });

    it('hides the tab and reads no review items for an AI index that does not dream', async () => {
      dreamingOf({ ...dreamingOn, enabled: false });

      renderWithProviders(servicesWithProposals());
      await waitForAiIndexDetailLoaded();

      expect(screen.queryByTestId('contextAiIndexDetailTab-review_items')).not.toBeInTheDocument();
      expect(mockUseReviewItems).toHaveBeenLastCalledWith('my-ai-index', { enabled: false });
    });

    it('hides the tab from a user who may not see proposed actions', async () => {
      dreamingOf(dreamingOn);
      const services = createServices();
      services.http.get.mockResolvedValue(aiIndex);

      renderWithProviders(services);
      await waitForAiIndexDetailLoaded();

      expect(screen.queryByTestId('contextAiIndexDetailTab-review_items')).not.toBeInTheDocument();
      expect(mockUseReviewItems).toHaveBeenLastCalledWith('my-ai-index', { enabled: false });
    });

    it('opens the tab from a deep link', async () => {
      dreamingOf(dreamingOn);

      renderWithProviders(servicesWithProposals(), undefined, reviewItemsPath);
      await waitForAiIndexDetailLoaded();

      expect(await screen.findByTestId('contextReviewItemsPanel')).toBeInTheDocument();
    });

    it('sends a deep link to the Overview when the tab is not available', async () => {
      const services = createServices();
      services.http.get.mockResolvedValue(aiIndex);

      renderWithProviders(services, undefined, reviewItemsPath);
      await waitForAiIndexDetailLoaded();

      await waitFor(() =>
        expect(screen.getByTestId('contextAiIndexDetailTab-overview')).toHaveAttribute(
          'aria-selected',
          'true'
        )
      );
      expect(screen.queryByTestId('contextReviewItemsPanel')).not.toBeInTheDocument();
    });

    it('waits for the dreaming config before it decides on a deep link', async () => {
      dreamingOf(undefined, true);

      renderWithProviders(servicesWithProposals(), undefined, reviewItemsPath);
      await waitForAiIndexDetailLoaded();

      expect(screen.queryByTestId('contextReviewItemsPanel')).not.toBeInTheDocument();
      expect(screen.getByTestId('contextAiIndexDetailTab-overview')).toHaveAttribute(
        'aria-selected',
        'false'
      );
    });
  });

  it('shows the Settings tab when memory is globally disabled', async () => {
    mockUseMemoryEnabled.mockReturnValue(false);
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);
    await waitForAiIndexDetailLoaded();

    expect(screen.getByTestId('contextAiIndexDetailTab-overview')).toBeInTheDocument();
    expect(screen.getByTestId('contextAiIndexDetailTab-settings')).toBeInTheDocument();
  });

  it('shows the Advanced settings section with backing index and delete panels', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);
    await waitForAiIndexDetailLoaded();
    fireEvent.click(await screen.findByTestId('contextAiIndexDetailTab-settings'));

    expect(await screen.findByTestId('contextAiIndexSettingsTab')).toBeInTheDocument();
    expect(screen.getByTestId('contextAiIndexSettingsBackingIndex')).toBeInTheDocument();
    expect(screen.getByTestId('contextAiIndexSettingsDelete')).toBeInTheDocument();
  });

  it('renders a back button linking to the AI indexes landing page', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);
    services.application.getUrlForApp.mockImplementation(
      (appId, options) => `/app/${appId}${options?.path ?? ''}`
    );

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(services.application.getUrlForApp).toHaveBeenCalledWith(
      CONTEXT_ENGINE_APP_ID,
      expect.objectContaining({ path: CONTEXT_ENGINE_PATHS.landing })
    );
    expect(screen.getByTestId(CONTEXT_ENGINE_BACK_BUTTON_TEST_SUBJ)).toHaveAttribute(
      'href',
      '/app/context_engine/'
    );
  });

  it('navigates to the landing page and prevents the anchor default navigation on back click', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    const backButton = screen.getByTestId(CONTEXT_ENGINE_BACK_BUTTON_TEST_SUBJ);
    const clickEvent = createEvent.click(backButton);
    fireEvent(backButton, clickEvent);

    expect(clickEvent.defaultPrevented).toBe(true);
    expect(services.application.navigateToApp).toHaveBeenCalledWith(
      CONTEXT_ENGINE_APP_ID,
      expect.objectContaining({ path: CONTEXT_ENGINE_PATHS.landing })
    );
  });

  it('shows add source cards when there are no sources', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });

    renderWithProviders(services);

    fireEvent.click(await screen.findByTestId('contextAiIndexDetailTab-sources'));
    expect(await screen.findByTestId('contextSourcesPanel')).toBeInTheDocument();
    expect(screen.getByTestId('contextAddElasticsearchDataCard')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('contextAiIndexDetailTab-overview'));
    expect(screen.getByTestId('contextAutomationsLocked')).toHaveAttribute(
      'aria-label',
      'Automations locked. Add a source in the Sources tab to unlock automations.'
    );
    expect(screen.queryByTestId('contextAiIndexAutomationsEmpty')).not.toBeInTheDocument();
  });

  it('shows automations once sources are configured', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(screen.queryByTestId('contextAutomationsLocked')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextAiIndexAutomationsEmpty')).toBeInTheDocument();
  });

  it('links automations to Settings instead of offering to add them on the Overview', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(screen.queryByTestId('contextAddAutomationButton')).not.toBeInTheDocument();

    const manageLink = screen.getByTestId('contextAutomationsManageInSettingsLink');
    expect(manageLink).toHaveAttribute(
      'data-ebt-action',
      CONTEXT_ENGINE_UI_EBT.action.automations.MANAGE_IN_SETTINGS
    );
    fireEvent.click(manageLink);

    expect(services.application.navigateToApp).toHaveBeenCalledWith(
      CONTEXT_ENGINE_APP_ID,
      expect.objectContaining({ path: getAiIndexAutomationsPath(aiIndex.id) })
    );
  });

  it('keeps automations visible when sources are removed but automations remain', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({
      ...aiIndex,
      sources: [],
      automations: [{ type: 'workflow', value: 'wf-1' }],
    });
    mockMgetWorkflows.mockResolvedValue([{ id: 'wf-1', name: 'My workflow', enabled: true }]);

    renderWithProviders(services);

    await screen.findByTestId(APP_HEADER_TEST_SUBJECTS.title);

    expect(screen.queryByTestId('contextAutomationsLocked')).not.toBeInTheDocument();
    expect(await screen.findByTestId('contextAiIndexAutomationRow')).toHaveTextContent(
      'My workflow'
    );
  });

  it('shows automations list once automations are configured', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({
      ...aiIndex,
      automations: [{ type: 'workflow', value: 'wf-1' }],
    });
    mockMgetWorkflows.mockResolvedValue([{ id: 'wf-1', name: 'My workflow', enabled: true }]);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(await screen.findByTestId('contextAiIndexAutomationRow')).toBeInTheDocument();
  });

  it('renders an error state when the fetch fails', async () => {
    const services = createServices();
    services.http.get.mockRejectedValue(new Error('boom'));

    renderWithProviders(services);

    expect(await screen.findByTestId('contextAiIndexDetailError')).toHaveTextContent('boom');
    expect(screen.getByTestId(CONTEXT_ENGINE_BACK_BUTTON_TEST_SUBJ)).toBeInTheDocument();
  });

  it('shows the description in the page header, not as an editable panel', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({
      ...aiIndex,
      description: 'Ops runbooks',
    });

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.description)).toHaveTextContent(
      'Ops runbooks'
    );
    expect(screen.queryByTestId('contextAddDescriptionButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextEditDescriptionButton')).not.toBeInTheDocument();
  });

  it('shows no header description when the AI index has none', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(screen.queryByTestId(APP_HEADER_TEST_SUBJECTS.description)).not.toBeInTheDocument();
  });

  it('shows the summary widgets on the Overview', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({
      ...aiIndex,
      automations: [{ type: 'workflow', value: 'wf-1' }],
    });

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    // The count leaves out relationships, as the Knowledge documents tab does.
    expect(screen.getByTestId('contextOverviewStatCardValue-knowledgeDocuments')).toHaveTextContent(
      '20'
    );
    expect(screen.getByTestId('contextOverviewStatCardValue-sources')).toHaveTextContent('1');
    expect(screen.getByTestId('contextOverviewStatCardValue-automations')).toHaveTextContent('1');
    expect(screen.getByTestId('contextOverviewRecentDocuments')).toBeInTheDocument();
    expect(screen.getByTestId('contextOverviewDocumentsChart')).toHaveTextContent(
      'Knowledge documents over time'
    );
    expect(screen.getByTestId('contextOverviewLearnMore')).toBeInTheDocument();
    expect(screen.queryByTestId('contextOverviewFailedRunsCallout')).not.toBeInTheDocument();
  });

  it('opens the Sources tab from its stat card', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();
    fireEvent.click(
      within(screen.getByTestId('contextOverviewStatCard-sources')).getByRole('link')
    );

    expect(services.application.navigateToApp).toHaveBeenCalledWith(
      CONTEXT_ENGINE_APP_ID,
      expect.objectContaining({ path: getAiIndexSourcesPath(aiIndex.id) })
    );
  });

  it('opens the automations on the Settings tab from the Automations card, also with memory off', async () => {
    mockUseMemoryEnabled.mockReturnValue(false);
    const services = createServices();
    services.http.get.mockResolvedValue({
      ...aiIndex,
      automations: [{ type: 'workflow', value: 'wf-1' }],
    });
    mockMgetWorkflows.mockResolvedValue([{ id: 'wf-1', name: 'My workflow', enabled: true }]);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();
    fireEvent.click(
      within(screen.getByTestId('contextOverviewStatCard-automations')).getByRole('link')
    );

    const settingsTab = await screen.findByTestId('contextAiIndexSettingsTab');
    expect(await within(settingsTab).findByTestId('contextAiIndexAutomationRow')).toHaveTextContent(
      'My workflow'
    );
    expect(scrollIntoView).toHaveBeenCalledWith({
      behavior: 'smooth',
      block: 'start',
    });
    expect(within(settingsTab).getByRole('heading', { name: 'Automations' })).toHaveFocus();
  });

  it('does not count dreaming automations while memory is off', async () => {
    mockUseMemoryEnabled.mockReturnValue(false);
    const services = createServices();
    services.http.get.mockResolvedValue({
      ...aiIndex,
      automations: [
        { type: 'workflow', value: 'wf-1' },
        {
          type: 'workflow',
          value: 'system-context-engine-dreaming-my-ai-index',
        },
      ],
    });

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(screen.getByTestId('contextOverviewStatCardValue-automations')).toHaveTextContent('1');
  });

  it('reads the count for the AI index in the URL, and lists recent documents on the Overview', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(mockUseListKi).toHaveBeenCalledWith({ aiIndexId: aiIndex.id, purpose: 'count' });
    expect(mockUseListKi).toHaveBeenCalledWith(
      expect.objectContaining({ aiIndexId: aiIndex.id, ...RECENT_KNOWLEDGE_DOCUMENTS_QUERY })
    );
  });

  it('keeps the chart next to the empty recent documents panel for a managed AI index with no documents', async () => {
    mockUseListKi.mockImplementation(() => ({
      ...defaultListKiMock,
      total: 0,
      summary: { total: 0, countsByType: [] },
    }));
    const services = createServices();
    services.http.get.mockResolvedValue({ ...aiIndex, managed: true });

    renderWithProviders(services);

    await screen.findByTestId('contextAiIndexDetailManagedBadge');

    expect(screen.getByTestId('contextOverviewStatCards')).toBeInTheDocument();
    expect(screen.getByTestId('contextOverviewRecentDocumentsEmpty')).toBeInTheDocument();
    expect(screen.getByTestId('contextOverviewDocumentsChart')).toBeInTheDocument();
    expect(screen.queryByTestId('contextOnboardingConnectAgentPanel')).not.toBeInTheDocument();
  });

  it('shows no knowledge documents count when the summary request fails', async () => {
    mockUseListKi.mockImplementation(() => ({
      ...defaultListKiMock,
      total: 0,
      summary: { total: 0, countsByType: [] },
      error: new Error('Request timed out'),
    }));
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(screen.getByTestId('contextOverviewStatCardValue-knowledgeDocuments')).toHaveTextContent(
      '-'
    );
  });

  it('shows the full Overview with the connect panel when the summary request fails', async () => {
    mockUseListKi.mockImplementation(() => ({
      ...defaultListKiMock,
      total: 0,
      summary: { total: 0, countsByType: [] },
      error: new Error('Request timed out'),
    }));
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(screen.getByTestId('contextOnboardingConnectAgentPanel')).toBeInTheDocument();
    expect(screen.getByTestId('contextOverviewStatCards')).toBeInTheDocument();
  });

  it('does not show the previous AI index summary while the new one loads', async () => {
    const otherAiIndex: GetAiIndexResponse = {
      ...aiIndex,
      id: 'other-ai-index',
    };
    closeSetupWizard(otherAiIndex.id);
    // `useListKi` keeps the previous AI index's response (25 documents) while this one loads.
    mockUseListKi.mockImplementation(() => ({
      ...defaultListKiMock,
      isPreviousData: true,
    }));
    const services = createServices();
    services.http.get.mockResolvedValue(otherAiIndex);

    renderWithProviders(services, undefined, getAiIndexDetailPath(otherAiIndex.id));

    await waitForAiIndexDetailLoaded();

    expect(screen.getByTestId('contextOverviewStatCard-knowledgeDocuments')).toBeInTheDocument();
    expect(
      screen.queryByTestId('contextOverviewStatCardValue-knowledgeDocuments')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('contextOverviewDocumentsChart')).toBeInTheDocument();
    expect(
      screen.queryByTestId('contextAiIndexDetailTab-knowledge_indicators')
    ).not.toBeInTheDocument();
  });

  it('shows the Overview sections with skeletons before the AI index has loaded', async () => {
    const services = createServices();
    let resolveAiIndexGet: (value: GetAiIndexResponse) => void = () => {};
    services.http.get.mockImplementation(
      () =>
        new Promise<GetAiIndexResponse>((resolve) => {
          resolveAiIndexGet = resolve;
        })
    );

    renderWithProviders(services);

    expect(await screen.findByTestId('contextOverviewStatCards')).toBeInTheDocument();
    expect(screen.queryByTestId('contextOverviewStatCardValue-sources')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('contextOverviewStatCardValue-automations')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('contextOverviewRecentDocuments')).toBeInTheDocument();
    expect(screen.getByTestId('contextOverviewDocumentsChart')).toBeInTheDocument();
    expect(screen.getByTestId('contextAiIndexDetailTab-sources')).toHaveTextContent(/^Sources$/);
    // The count loads in parallel with the AI index.
    expect(mockUseListKi).toHaveBeenCalledWith({ aiIndexId: aiIndex.id, purpose: 'count' });

    resolveAiIndexGet(aiIndex);

    expect(await screen.findByTestId('contextOverviewStatCardValue-sources')).toHaveTextContent(
      '1'
    );
    expect(screen.getByTestId('contextAiIndexDetailTab-sources')).toHaveTextContent('Sources1');
  });

  it('shows the Manage in Settings link only once the AI index is known to be editable', async () => {
    const services = createServices();
    let resolveAiIndexGet: (value: GetAiIndexResponse) => void = () => {};
    services.http.get.mockImplementation(
      () =>
        new Promise<GetAiIndexResponse>((resolve) => {
          resolveAiIndexGet = resolve;
        })
    );

    renderWithProviders(services);

    expect(screen.queryByTestId('contextAutomationsManageInSettingsLink')).not.toBeInTheDocument();

    resolveAiIndexGet(aiIndex);

    expect(await screen.findByTestId('contextAutomationsManageInSettingsLink')).toBeInTheDocument();
  });

  it('warns about a failed automation run', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({
      ...aiIndex,
      automations: [{ type: 'workflow', value: 'wf-1' }],
    });
    mockMgetWorkflows.mockResolvedValue([
      {
        id: 'wf-1',
        name: 'My workflow',
        enabled: true,
        definition: { name: 'My workflow' },
      },
    ]);
    mockGetWorkflowExecutions.mockImplementation(async (_workflowId, query) => ({
      results: query.statuses
        ? []
        : [
            {
              id: 'run-1',
              status: ExecutionStatus.FAILED,
              error: { type: 'Error', message: 'boom' },
            },
          ],
    }));

    renderWithProviders(services);

    expect(await screen.findByTestId('contextOverviewFailedRunsMessage')).toHaveTextContent(
      'My workflow: boom'
    );
  });

  it('edits the description on the Settings tab and refetches the AI index', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);
    services.http.put.mockResolvedValue({ status: 'updated' });

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();
    expect(services.http.get).toHaveBeenCalledTimes(1);

    fireEvent.click(await screen.findByTestId('contextAiIndexDetailTab-settings'));
    await screen.findByTestId('contextAiIndexSettingsTab');

    const textArea = screen.getByTestId('contextDescriptionTextArea');
    expect(screen.queryByTestId('contextDescriptionSaveButton')).not.toBeInTheDocument();

    fireEvent.change(textArea, {
      target: { value: 'A brand new description' },
    });
    expect(screen.getByTestId('contextDescriptionSaveButton')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('contextDescriptionSaveButton'));

    await waitFor(() => {
      expect(services.http.put).toHaveBeenCalledWith(
        '/api/context_engine/ai_index/my-ai-index',
        expect.objectContaining({
          body: JSON.stringify({
            dest: { type: 'data_stream', value: 'ai-index-ds-my-ai-index' },
            automations: [],
            sources: [{ type: 'esql', value: 'FROM My view' }],
            traces: [],
            description: 'A brand new description',
          }),
        })
      );
    });

    await waitFor(() => {
      expect(screen.queryByTestId('contextDescriptionSaveButton')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('contextDescriptionTextArea')).toBeInTheDocument();
    expect(services.http.get).toHaveBeenCalledTimes(2);
  });

  it('shows saved sources with add cards when sources already exist', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();
    await openSourcesTab();

    expect(screen.getByTestId('contextSelectedSource-esql-0')).toBeInTheDocument();
    expect(screen.getByTestId('contextAddElasticsearchDataCard')).toBeInTheDocument();
    expect(screen.queryByTestId('contextAddElasticsearchDataPanel')).not.toBeInTheDocument();
  });

  it('saves edited sources and refetches the AI index', async () => {
    const services = createServices();
    const indexWithoutSources = { ...aiIndex, sources: [] };
    const indexWithSources = {
      ...aiIndex,
      sources: [{ type: 'esql', value: 'FROM My view' }],
    };
    services.http.get
      .mockResolvedValueOnce(indexWithoutSources)
      .mockResolvedValueOnce(indexWithSources);
    services.http.put.mockResolvedValue({ status: 'updated' });

    renderWithProviders(services);

    fireEvent.click(await screen.findByTestId('contextAiIndexDetailTab-sources'));
    await screen.findByTestId('contextSourcesPanel');
    expect(services.http.get).toHaveBeenCalledTimes(1);

    await addEsqlSourceViaPanel('FROM My view');

    await waitFor(() => {
      expect(services.http.put).toHaveBeenCalledWith(
        '/api/context_engine/ai_index/my-ai-index',
        expect.objectContaining({
          body: JSON.stringify({
            dest: { type: 'data_stream', value: 'ai-index-ds-my-ai-index' },
            automations: [],
            sources: [{ type: 'esql', value: 'FROM My view' }],
            traces: [],
          }),
        })
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('contextSelectedSource-esql-0')).toHaveTextContent('FROM My view');
    });
    expect(screen.queryByTestId('contextAddElasticsearchDataPanel')).not.toBeInTheDocument();
    expect(services.http.get).toHaveBeenCalledTimes(2);
  });

  it('renders an empty state when there are no automations', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(screen.getByTestId('contextAiIndexAutomationsEmpty')).toBeInTheDocument();
    expect(mockMgetWorkflows).not.toHaveBeenCalled();
  });

  it('shows the Add automation menu on the Settings tab once the AI index has loaded', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services, undefined, getAiIndexSettingsPath(aiIndex.id));

    expect(screen.queryByTestId('contextAddAutomationButton')).not.toBeInTheDocument();

    await waitForAiIndexDetailLoaded();

    expect(await screen.findByTestId('contextAddAutomationButton')).toBeEnabled();
  });

  it('creates a workflow from the Settings tab, attaches it, and opens the editor', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);
    services.http.put.mockResolvedValue({ status: 'updated' });

    renderWithProviders(services, undefined, getAiIndexSettingsPath(aiIndex.id));

    await waitForAiIndexDetailLoaded();

    fireEvent.click(await screen.findByTestId('contextAddAutomationButton'));
    fireEvent.click(screen.getByTestId('contextCreateAutomationButton'));

    await waitFor(() => {
      expect(mockCreateWorkflow).toHaveBeenCalledWith({
        yaml: expect.stringContaining('my-ai-index automation'),
      });
    });

    await waitFor(() => {
      expect(services.http.put).toHaveBeenCalledWith(
        '/api/context_engine/ai_index/my-ai-index',
        expect.objectContaining({
          body: JSON.stringify({
            dest: { type: 'data_stream', value: 'ai-index-ds-my-ai-index' },
            automations: [{ type: 'workflow', value: 'wf-created' }],
            sources: [{ type: 'esql', value: 'FROM My view' }],
            traces: [],
          }),
        })
      );
    });

    expect(services.application.navigateToApp).toHaveBeenCalledWith('workflows', {
      path: '/wf-created?returnApp=context_engine&returnPath=%2Fai_index%2Fmy-ai-index%2Fsettings',
    });
  });

  it('keeps the rows rendered while the summaries for an edited list resolve', async () => {
    const services = createServices();
    const indexWithTwoAutomations = {
      ...aiIndex,
      automations: [
        { type: 'workflow', value: 'wf-1' },
        { type: 'workflow', value: 'wf-2' },
      ],
    };
    services.http.get.mockResolvedValueOnce(indexWithTwoAutomations).mockResolvedValue({
      ...aiIndex,
      automations: [{ type: 'workflow', value: 'wf-1' }],
    });
    services.http.put.mockResolvedValue({ status: 'updated' });
    mockMgetWorkflows.mockResolvedValue([
      { id: 'wf-1', name: 'My workflow', enabled: true },
      { id: 'wf-2', name: 'Another workflow', enabled: false },
    ]);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();
    expect(await screen.findAllByTestId('contextAiIndexAutomationRow')).toHaveLength(2);

    // Removing changes the summaries query key, which must not send the panel back to its loading state.
    await removeAutomationFromRow(1);

    expect(screen.queryByTestId('contextAiIndexAutomationsLoading')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('contextAiIndexAutomationRow')).toHaveTextContent('My workflow');
    });
  });

  it('lists existing automations with the resolved workflow name and status', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({
      ...aiIndex,
      automations: [{ type: 'workflow', value: 'wf-1' }],
    });
    mockMgetWorkflows.mockResolvedValue([{ id: 'wf-1', name: 'My workflow', enabled: true }]);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(await screen.findByTestId('contextAiIndexAutomationRow')).toHaveTextContent(
      'My workflow'
    );
    expect(screen.getByTestId('contextAiIndexAutomationRow')).toHaveTextContent('Enabled');
    expect(mockMgetWorkflows).toHaveBeenCalledWith({
      ids: ['wf-1'],
      source: ['id', 'name', 'enabled', 'managed', 'definition'],
    });
  });

  it('hides edit controls and shows the managed badge for managed AI indexes', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({
      ...aiIndex,
      managed: true,
      automations: [{ type: 'workflow', value: 'wf-1' }],
    });
    mockMgetWorkflows.mockResolvedValue([{ id: 'wf-1', name: 'My workflow', enabled: true }]);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(screen.getByTestId('contextAiIndexDetailManagedBadge')).toHaveTextContent('Managed');
    fireEvent.click(await screen.findByTestId('contextAutomationRowActionsButton'));
    expect(screen.queryByTestId('contextRemoveAutomationButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextAddAutomationButton')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('contextAiIndexDetailTab-sources'));
    await screen.findByTestId('contextSourcesPanel');
    expect(screen.queryByTestId('contextAddElasticsearchDataCard')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextAddConnectorsCard')).not.toBeInTheDocument();
  });

  it('shows all overview sections for managed AI indexes without setup locks', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({
      ...aiIndex,
      managed: true,
      sources: [],
      automations: [],
    });

    renderWithProviders(services);

    await screen.findByTestId('contextAiIndexDetailManagedBadge');

    expect(screen.queryByTestId('contextAutomationsLocked')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextAiIndexAutomationsEmpty')).toBeInTheDocument();
  });

  it('shows managed AI indexes read-only on the Overview', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({
      ...aiIndex,
      managed: true,
      sources: [],
      automations: [{ type: 'workflow', value: 'wf-1' }],
    });
    mockMgetWorkflows.mockResolvedValue([
      {
        id: 'wf-1',
        name: 'My workflow',
        enabled: true,
        definition: { name: 'My workflow' },
      },
    ]);
    mockGetWorkflowExecutions.mockImplementation(async (_workflowId, query) => ({
      results: query.statuses ? [] : [{ id: 'run-1', status: ExecutionStatus.FAILED, error: null }],
    }));

    renderWithProviders(services);

    await screen.findByTestId('contextAiIndexDetailManagedBadge');
    expect(await screen.findByTestId('contextAiIndexAutomationRow')).toBeInTheDocument();

    expect(screen.getByTestId('contextOverviewStatCardValue-sources')).toHaveTextContent('-');
    expect(screen.getByTestId('contextOverviewRecentDocuments')).toBeInTheDocument();
    expect(screen.queryByTestId('contextAutomationsManageInSettingsLink')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextAddAutomationButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextOverviewLearnMore')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextOverviewFailedRunsCallout')).not.toBeInTheDocument();
  });

  it('shows edit controls and no managed badge for non-managed AI indexes', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({ ...aiIndex, managed: false });

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();

    expect(screen.queryByTestId('contextAiIndexDetailManagedBadge')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('contextAiIndexDetailTab-sources'));
    expect(screen.getByTestId('contextAddElasticsearchDataCard')).toBeInTheDocument();
  });

  it('renders connector sources using the connector id when no name is resolved', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({
      ...aiIndex,
      sources: [{ type: 'connector', value: 'connector-abc' }],
    });

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();
    await openSourcesTab();

    const connectorCard = screen.getByTestId('contextSelectedSource-connector-0');
    expect(connectorCard).toHaveTextContent('connector-abc');
    expect(connectorCard).toHaveTextContent('Connector');
  });

  it('removes an automation and refetches', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue({
      ...aiIndex,
      automations: [{ type: 'workflow', value: 'wf-1' }],
    });
    services.http.put.mockResolvedValue({ status: 'updated' });
    mockMgetWorkflows.mockResolvedValue([{ id: 'wf-1', name: 'My workflow', enabled: true }]);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();
    expect(services.http.get).toHaveBeenCalledTimes(1);

    await removeAutomationFromRow(0);

    await waitFor(() => {
      expect(services.http.put).toHaveBeenCalledWith(
        '/api/context_engine/ai_index/my-ai-index',
        expect.objectContaining({
          body: JSON.stringify({
            dest: { type: 'data_stream', value: 'ai-index-ds-my-ai-index' },
            automations: [],
            sources: [{ type: 'esql', value: 'FROM My view' }],
            traces: [],
          }),
        })
      );
    });

    expect(services.http.get).toHaveBeenCalledTimes(2);
  });

  it('switches to the Knowledge Indicators tab', async () => {
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);
    services.application.capabilities = {
      ...services.application.capabilities,
      discover_v2: { show: true },
      index_management: {
        ...services.application.capabilities.index_management,
        monitor: true,
      },
    };
    const history = createMemoryHistory({
      initialEntries: [{ pathname: getAiIndexDetailPath(aiIndex.id) }],
    });
    services.application.navigateToApp.mockImplementation(async (_appId, options) => {
      history.push(options?.path ?? '');
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <MockChromeContextProvider chrome={services.chrome}>
        <I18nProvider>
          <EuiProvider>
            <KibanaContextProvider
              services={{
                ...services,
                triggersActionsUi: triggersActionsUiMock.createStart(),
              }}
            >
              <QueryClientProvider client={queryClient}>
                <Router history={history}>
                  <Route path={AI_INDEX_DETAIL_ROUTE_PATHS} exact component={AiIndexDetailPage} />
                </Router>
              </QueryClientProvider>
            </KibanaContextProvider>
          </EuiProvider>
        </I18nProvider>
      </MockChromeContextProvider>
    );

    await waitForAiIndexDetailLoaded();

    expect(screen.queryByTestId('contextListKiPanel')).not.toBeInTheDocument();
    expect(history.location.pathname).toBe(getAiIndexDetailPath(aiIndex.id));

    fireEvent.click(await screen.findByTestId('contextAiIndexDetailTab-knowledge_indicators'));

    expect(services.application.navigateToApp).toHaveBeenCalledWith(
      CONTEXT_ENGINE_APP_ID,
      expect.objectContaining({
        path: getAiIndexKnowledgeDocumentsPath(aiIndex.id),
      })
    );
    expect(screen.getByTestId('contextListKiPanel')).toBeInTheDocument();
    expect(history.location.pathname).toBe(getAiIndexKnowledgeDocumentsPath(aiIndex.id));
    expect(screen.queryByTestId('contextListKiPanelDestLink')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextListKiPanelSummary')).not.toBeInTheDocument();

    const discoverLink = await screen.findByTestId('contextListKiDiscoverLink');
    expect(discoverLink).toHaveAttribute('href', '/app/discover');
  });

  it('hides the Knowledge Indicators tab when there are no KIs', async () => {
    mockUseListKi.mockImplementation(() => ({
      ...defaultListKiMock,
      total: 0,
      summary: { total: 0, countsByType: [] },
    }));
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();
    await openSourcesTab();

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.tabs)).toBeInTheDocument();
    expect(screen.getByTestId('contextAiIndexDetailTab-overview')).toBeInTheDocument();
    expect(
      screen.queryByTestId('contextAiIndexDetailTab-knowledge_indicators')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('contextSelectedSource-esql-0')).toBeInTheDocument();
  });

  it('shows the Knowledge Indicators tab on a deep link before the AI index has loaded', async () => {
    mockUseListKi.mockImplementation(() => ({
      ...defaultListKiMock,
      isLoading: true,
    }));
    const services = createServices();
    let resolveAiIndexGet: (value: GetAiIndexResponse) => void = () => {};
    services.http.get.mockImplementation(
      () =>
        new Promise<GetAiIndexResponse>((resolve) => {
          resolveAiIndexGet = resolve;
        })
    );
    const history = createMemoryHistory({
      initialEntries: [{ pathname: getAiIndexKnowledgeDocumentsPath(aiIndex.id) }],
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <MockChromeContextProvider chrome={services.chrome}>
        <I18nProvider>
          <EuiProvider>
            <KibanaContextProvider
              services={{
                ...services,
                triggersActionsUi: triggersActionsUiMock.createStart(),
              }}
            >
              <QueryClientProvider client={queryClient}>
                <Router history={history}>
                  <Route path={AI_INDEX_DETAIL_ROUTE_PATHS} exact component={AiIndexDetailPage} />
                </Router>
              </QueryClientProvider>
            </KibanaContextProvider>
          </EuiProvider>
        </I18nProvider>
      </MockChromeContextProvider>
    );

    expect(screen.getByTestId('contextAiIndexDetailTab-knowledge_indicators')).toBeInTheDocument();
    expect(screen.queryByTestId('contextListKiPanel')).not.toBeInTheDocument();

    resolveAiIndexGet(aiIndex);

    expect(await screen.findByTestId('contextListKiPanel')).toBeInTheDocument();
  });

  it('opens the Knowledge Indicators tab from the URL while the KI summary is loading', async () => {
    mockUseListKi.mockImplementation(() => ({
      ...defaultListKiMock,
      isLoading: true,
    }));
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);
    const history = createMemoryHistory({
      initialEntries: [{ pathname: getAiIndexKnowledgeDocumentsPath(aiIndex.id) }],
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <MockChromeContextProvider chrome={services.chrome}>
        <I18nProvider>
          <EuiProvider>
            <KibanaContextProvider
              services={{
                ...services,
                triggersActionsUi: triggersActionsUiMock.createStart(),
              }}
            >
              <QueryClientProvider client={queryClient}>
                <Router history={history}>
                  <Route path={AI_INDEX_DETAIL_ROUTE_PATHS} exact component={AiIndexDetailPage} />
                </Router>
              </QueryClientProvider>
            </KibanaContextProvider>
          </EuiProvider>
        </I18nProvider>
      </MockChromeContextProvider>
    );

    expect(await screen.findByTestId('contextListKiPanel')).toBeInTheDocument();
    expect(history.location.pathname).toBe(getAiIndexKnowledgeDocumentsPath(aiIndex.id));
    expect(screen.getByTestId('contextAiIndexDetailTab-knowledge_indicators')).toBeInTheDocument();
  });

  it('hides the Knowledge Indicators tab while the KI summary is loading', async () => {
    mockUseListKi.mockImplementation(() => ({
      ...defaultListKiMock,
      isLoading: true,
    }));
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();
    await openSourcesTab();

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.tabs)).toBeInTheDocument();
    expect(screen.getByTestId('contextAiIndexDetailTab-overview')).toBeInTheDocument();
    expect(
      screen.queryByTestId('contextAiIndexDetailTab-knowledge_indicators')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('contextSelectedSource-esql-0')).toBeInTheDocument();
  });

  it('hides the Knowledge Indicators tab when the KI summary request fails', async () => {
    mockUseListKi.mockImplementation(() => ({
      ...defaultListKiMock,
      total: 0,
      summary: { total: 0, countsByType: [] },
      error: new Error('Request timed out'),
    }));
    const services = createServices();
    services.http.get.mockResolvedValue(aiIndex);

    renderWithProviders(services);

    await waitForAiIndexDetailLoaded();
    await openSourcesTab();

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.tabs)).toBeInTheDocument();
    expect(screen.getByTestId('contextAiIndexDetailTab-overview')).toBeInTheDocument();
    expect(
      screen.queryByTestId('contextAiIndexDetailTab-knowledge_indicators')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('contextSelectedSource-esql-0')).toBeInTheDocument();
  });

  describe('setup-only Overview (0 knowledge documents)', () => {
    // A new AI index: no documents, and no memory from an agent yet.
    const withEmptyKi = () => {
      mockUseListKi.mockImplementation(() => ({
        ...defaultListKiMock,
        total: 0,
        summary: { total: 0, countsByType: [] },
      }));
      mockUseSessionMemoryExists.mockImplementation(() => sessionMemoryResult({ exists: false }));
    };

    beforeAll(() => {
      document.execCommand = jest.fn(() => true);
    });

    const expectOnlySetupOnOverview = () => {
      expect(screen.getByTestId('contextOnboardingConnectAgentPanel')).toBeInTheDocument();
      expect(screen.queryByTestId('contextOverviewStatCards')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextOverviewRecentDocuments')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextOverviewDocumentsChart')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextAutomationsLocked')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextAiIndexAutomationsEmpty')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextAiIndexAutomationRow')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextAiIndexSpendPanel')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextOverviewLearnMore')).not.toBeInTheDocument();
    };

    it('shows only the onboarding panel when there are no sources, automations, or KIs', async () => {
      withEmptyKi();
      const services = createServices();
      services.http.get.mockResolvedValue({
        ...aiIndex,
        sources: [],
        automations: [],
      });

      renderWithProviders(services);

      await waitForAiIndexDetailLoaded();

      expectOnlySetupOnOverview();
      expect(screen.getByTestId('contextAiIndexDetailTab-sources')).toBeInTheDocument();
      expect(screen.getByTestId('contextAiIndexDetailTab-settings')).toBeInTheDocument();
    });

    it('shows only the onboarding panel when sources exist but no knowledge indicators', async () => {
      withEmptyKi();
      const services = createServices();
      services.http.get.mockResolvedValue(aiIndex);

      renderWithProviders(services);

      await waitForAiIndexDetailLoaded();

      expectOnlySetupOnOverview();
    });

    it('keeps recorded spend on the Settings tab only, not under the setup prompt', async () => {
      withEmptyKi();
      const services = createServices();
      services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });
      mockUseAiIndexSpend.mockReturnValue(retainedSpendResult as never);

      renderWithProviders(services);
      await waitForAiIndexDetailLoaded();
      expect(screen.getByTestId('contextOnboardingConnectAgentPanel')).toBeInTheDocument();
      expect(screen.queryByTestId('contextAiIndexSpendPanel')).not.toBeInTheDocument();
      cleanup();

      renderWithProviders(services, undefined, getAiIndexSettingsPath(aiIndex.id));
      expect(await screen.findByTestId('contextAiIndexSpendPanel')).toBeInTheDocument();
    });

    it('mounts the spend panel on the Settings tab when the spend lookup failed', async () => {
      withEmptyKi();
      const services = createServices();
      services.http.get.mockResolvedValue({ ...aiIndex, sources: [], automations: [] });
      mockUseAiIndexSpend.mockReturnValue({
        spend: undefined,
        isLoading: false,
        error: new Error('spend lookup failed'),
      } as never);

      renderWithProviders(services, undefined, getAiIndexSettingsPath(aiIndex.id));

      expect(await screen.findByTestId('contextAiIndexSpendPanel')).toBeInTheDocument();
    });

    it('keeps the spend panel mounted after its own retry clears the lookup error', async () => {
      withEmptyKi();
      const services = createServices();
      services.http.get.mockResolvedValue({ ...aiIndex, sources: [], automations: [] });
      // Only the page's own observer sees the error: the mounted panel's retry clears it.
      let failedOnce = false;
      mockUseAiIndexSpend.mockImplementation(((aiIndexId?: string) => {
        if (aiIndexId !== undefined && !failedOnce) {
          failedOnce = true;
          return { spend: undefined, isLoading: false, error: new Error('spend lookup failed') };
        }
        return { spend: undefined, isLoading: true, error: undefined };
      }) as never);

      renderWithProviders(services, undefined, getAiIndexSettingsPath(aiIndex.id));

      expect(await screen.findByTestId('contextAiIndexSpendPanel')).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByTestId('contextAiIndexSpendPanel')).toBeInTheDocument()
      );
    });

    it('shows only the onboarding panel with a memory but no knowledge indicators', async () => {
      withEmptyKi();
      mockUseSessionMemoryExists.mockImplementation(() => sessionMemoryResult({ exists: true }));
      const services = createServices();
      services.http.get.mockResolvedValue({
        ...aiIndex,
        sources: [],
        automations: [],
      });

      renderWithProviders(services);

      await waitForAiIndexDetailLoaded();

      expectOnlySetupOnOverview();
      expect(screen.getByTestId('contextOnboardingAgentConnectedBadge')).toBeInTheDocument();
    });

    it('shows the AI index created callout above the onboarding panel', async () => {
      withEmptyKi();
      const services = createServices();
      services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });

      renderWithProviders(services, AI_INDEX_CREATED_LOCATION_STATE);

      // The callout also shows on the full Overview while the AI index loads.
      await screen.findByTestId('contextOnboardingConnectAgentPanel');
      expect(screen.getByTestId('contextAiIndexCreatedCallout')).toBeInTheDocument();
      expectOnlySetupOnOverview();
    });

    it('still warns about a failed automation run next to the onboarding panel', async () => {
      withEmptyKi();
      const services = createServices();
      services.http.get.mockResolvedValue({
        ...aiIndex,
        automations: [{ type: 'workflow', value: 'wf-1' }],
      });
      mockMgetWorkflows.mockResolvedValue([
        {
          id: 'wf-1',
          name: 'My workflow',
          enabled: true,
          definition: { name: 'My workflow' },
        },
      ]);
      mockGetWorkflowExecutions.mockImplementation(async (_workflowId, query) => ({
        results: query.statuses
          ? []
          : [
              {
                id: 'run-1',
                status: ExecutionStatus.FAILED,
                error: { type: 'Error', message: 'boom' },
              },
            ],
      }));

      renderWithProviders(services);

      expect(await screen.findByTestId('contextOverviewFailedRunsMessage')).toHaveTextContent(
        'My workflow: boom'
      );
      expectOnlySetupOnOverview();
    });

    it('opens the automations on the Settings tab when several runs failed', async () => {
      withEmptyKi();
      const services = createServices();
      services.http.get.mockResolvedValue({
        ...aiIndex,
        automations: [
          { type: 'workflow', value: 'wf-1' },
          { type: 'workflow', value: 'wf-2' },
        ],
      });
      mockMgetWorkflows.mockResolvedValue([
        {
          id: 'wf-1',
          name: 'First',
          enabled: true,
          definition: { name: 'First' },
        },
        {
          id: 'wf-2',
          name: 'Second',
          enabled: true,
          definition: { name: 'Second' },
        },
      ]);
      mockGetWorkflowExecutions.mockImplementation(async (workflowId, query) => ({
        results: query.statuses
          ? []
          : [
              {
                id: `${workflowId}-run`,
                status: ExecutionStatus.FAILED,
                error: { type: 'Error', message: 'boom' },
              },
            ],
      }));

      renderWithProviders(services);

      const viewAutomationsLink = await screen.findByTestId(
        'contextOverviewFailedRunsViewAutomationsLink'
      );
      expect(viewAutomationsLink).toHaveAttribute(
        'href',
        `/app/${CONTEXT_ENGINE_APP_ID}${getAiIndexAutomationsPath(aiIndex.id)}`
      );
      fireEvent.click(viewAutomationsLink);

      expect(services.application.navigateToApp).toHaveBeenCalledWith(
        CONTEXT_ENGINE_APP_ID,
        expect.objectContaining({ path: getAiIndexAutomationsPath(aiIndex.id) })
      );
      const settingsTab = await screen.findByTestId('contextAiIndexSettingsTab');
      expect(await within(settingsTab).findAllByTestId('contextAiIndexAutomationRow')).toHaveLength(
        2
      );
      expect(scrollIntoView).toHaveBeenCalledWith({
        behavior: 'smooth',
        block: 'start',
      });
      expect(within(settingsTab).getByRole('heading', { name: 'Automations' })).toHaveFocus();
    });

    it('shows the full Overview with the onboarding panel once a knowledge indicator exists', async () => {
      const services = createServices();
      services.http.get.mockResolvedValue({
        ...aiIndex,
        sources: [],
        automations: [],
      });

      renderWithProviders(services);

      await waitForAiIndexDetailLoaded();

      expect(screen.getByTestId('contextOnboardingConnectAgentPanel')).toBeInTheDocument();
      expect(screen.getByTestId('contextOverviewStatCards')).toBeInTheDocument();
      expect(screen.getByTestId('contextOverviewDocumentsChart')).toBeInTheDocument();
      expect(screen.getByTestId('contextOverviewLearnMore')).toBeInTheDocument();
    });

    it('templates the onboarding prompts with the AI index id', async () => {
      withEmptyKi();
      const services = createServices();
      services.http.get.mockResolvedValue({
        ...aiIndex,
        sources: [],
        automations: [],
      });

      renderWithProviders(services);

      await waitForAiIndexDetailLoaded();

      const codeBlock = screen.getByTestId('contextOnboardingPromptCodeBlock');
      expect(codeBlock).toHaveTextContent(`"${aiIndex.id}" AI index`);

      fireEvent.click(screen.getByTestId('contextOnboardingAgentTab-codingAgent'));

      expect(codeBlock).toHaveTextContent(`connecting yourself to the "${aiIndex.id}" AI index`);
      expect(codeBlock).toHaveTextContent(`GET /api/context_engine/ai_index/${aiIndex.id}`);
    });

    it('copies the prompt and shows EuiCopy feedback when the copy button is clicked', async () => {
      withEmptyKi();
      const services = createServices();
      services.http.get.mockResolvedValue({
        ...aiIndex,
        sources: [],
        automations: [],
      });

      renderWithProviders(services);

      await waitForAiIndexDetailLoaded();
      fireEvent.click(screen.getByTestId('contextOnboardingCopyPromptButton'));

      expect(document.querySelector('[aria-live="assertive"]')).toHaveTextContent(
        'Prompt copied to clipboard'
      );
      expect(services.notifications.toasts.addSuccess).not.toHaveBeenCalled();
    });

    describe('connect panel on the full Overview', () => {
      // Documents from sources, but no memory from an agent yet.
      const withoutMemories = () =>
        mockUseSessionMemoryExists.mockImplementation(() => sessionMemoryResult({ exists: false }));

      beforeEach(() => {
        closeSetupWizard();
      });

      it('keeps the connect panel without a memory and shows no Not connected badge', async () => {
        withoutMemories();
        const services = createServices();
        services.http.get.mockResolvedValue(aiIndex);

        renderWithProviders(services);

        await waitForAiIndexDetailLoaded();

        expect(screen.getByTestId('contextOnboardingConnectAgentPanel')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('contextOnboardingAgentTab-codingAgent'));
        expect(screen.getByTestId('contextOnboardingPromptCodeBlock')).toHaveTextContent(
          'Ask the user for one thing about this project'
        );
        expect(
          screen.queryByTestId('contextOnboardingAgentConnectedBadge')
        ).not.toBeInTheDocument();
        expect(
          screen.queryByTestId('contextAiIndexDetailNotConnectedBadge')
        ).not.toBeInTheDocument();
      });

      it('keeps the connect panel and the prompt with a memory, and shows the connected badge', async () => {
        const services = createServices();
        services.http.get.mockResolvedValue(aiIndex);

        renderWithProviders(services);

        await waitForAiIndexDetailLoaded();

        expect(screen.getByTestId('contextOnboardingConnectAgentPanel')).toBeInTheDocument();
        expect(screen.getByTestId('contextOnboardingPromptCodeBlock')).toBeInTheDocument();
        expect(screen.getByTestId('contextOnboardingAgentConnectedBadge')).toBeInTheDocument();
        expect(screen.queryByTestId('contextOnboardingMemoryReceived')).not.toBeInTheDocument();
        expect(screen.getByTestId('contextOverviewStatCards')).toBeInTheDocument();
      });

      it('shows the connect panel with memory off', async () => {
        mockUseMemoryEnabled.mockReturnValue(false);
        const services = createServices();
        services.http.get.mockResolvedValue(aiIndex);

        renderWithProviders(services);

        await waitForAiIndexDetailLoaded();

        expect(screen.getByTestId('contextOnboardingConnectAgentPanel')).toBeInTheDocument();
        expect(screen.getByTestId('contextOnboardingPromptCodeBlock')).not.toHaveTextContent(
          'Ask the user for one thing about this project'
        );
        expect(
          screen.queryByTestId('contextOnboardingAgentConnectedBadge')
        ).not.toBeInTheDocument();
      });

      it('shows the connect panel and the lower Overview while the memory check loads', async () => {
        mockUseSessionMemoryExists.mockImplementation(() =>
          sessionMemoryResult({ exists: false, isLoading: true })
        );
        const services = createServices();
        services.http.get.mockResolvedValue(aiIndex);

        renderWithProviders(services);

        await waitForAiIndexDetailLoaded();

        expect(screen.getByTestId('contextOnboardingConnectAgentPanel')).toBeInTheDocument();
        expect(screen.getByTestId('contextOverviewLearnMore')).toBeInTheDocument();
        expect(screen.queryByTestId('contextAiIndexOverviewLowerLoading')).not.toBeInTheDocument();
      });

      it('shows the onboarding panel on the no docs Overview while the memory check loads', async () => {
        withEmptyKi();
        mockUseSessionMemoryExists.mockImplementation(() =>
          sessionMemoryResult({ exists: false, isLoading: true })
        );
        const services = createServices();
        services.http.get.mockResolvedValue({ ...aiIndex, sources: [] });

        renderWithProviders(services);

        await waitForAiIndexDetailLoaded();

        expectOnlySetupOnOverview();
        expect(screen.queryByTestId('contextAiIndexOverviewLowerLoading')).not.toBeInTheDocument();
      });

      it('shows the connect panel to a user who cannot write', async () => {
        withoutMemories();
        const services = createServices();
        services.application.capabilities = {
          ...services.application.capabilities,
          contextEngine: { show: true, [uiPrivileges.write]: false },
        };
        services.http.get.mockResolvedValue(aiIndex);

        renderWithProviders(services);

        await waitForAiIndexDetailLoaded();

        expect(screen.getByTestId('contextOnboardingConnectAgentPanel')).toBeInTheDocument();
        expect(
          screen.queryByTestId('contextOnboardingAgentConnectedBadge')
        ).not.toBeInTheDocument();
      });

      it('shows no connect panel for a managed AI index', async () => {
        const services = createServices();
        services.http.get.mockResolvedValue({ ...aiIndex, managed: true });

        renderWithProviders(services);

        await screen.findByTestId('contextAiIndexDetailManagedBadge');

        expect(screen.getByTestId('contextOverviewStatCards')).toBeInTheDocument();
        expect(screen.queryByTestId('contextOnboardingConnectAgentPanel')).not.toBeInTheDocument();
      });
    });

    // The timer itself is tested in use_setup_poll.test.ts.
    describe('checking for progress', () => {
      const mockRefetchDocumentCount = jest.fn();

      const withCounts = ({ memories, documents }: { memories: number; documents: number }) => {
        mockUseSessionMemoryExists.mockImplementation(() =>
          sessionMemoryResult({ exists: memories > 0 })
        );
        mockUseListKi.mockImplementation(() => ({
          ...defaultListKiMock,
          total: documents,
          summary: { total: documents, countsByType: [] },
          refetch: mockRefetchDocumentCount,
        }));
      };

      const renderAndExpectSetupPoll = async (
        expected: {
          isActive: boolean;
          isWaitingForAgent: boolean;
          isWaitingForDocuments: boolean;
        },
        pathname?: string
      ) => {
        const services = createServices();
        services.http.get.mockResolvedValue(aiIndex);
        renderWithProviders(services, undefined, pathname);
        await waitForAiIndexDetailLoaded();

        await waitFor(() =>
          expect(mockUseSetupPoll).toHaveBeenLastCalledWith(expect.objectContaining(expected))
        );
      };

      it('waits for the agent and the documents while both counts are 0', async () => {
        withCounts({ memories: 0, documents: 0 });

        await renderAndExpectSetupPoll({
          isActive: true,
          isWaitingForAgent: true,
          isWaitingForDocuments: true,
        });
      });

      it('waits only for documents with memory off', async () => {
        mockUseMemoryEnabled.mockReturnValue(false);
        withCounts({ memories: 0, documents: 0 });

        await renderAndExpectSetupPoll({
          isActive: true,
          isWaitingForAgent: false,
          isWaitingForDocuments: true,
        });
      });

      it('waits only for the agent once documents exist', async () => {
        withCounts({ memories: 0, documents: 3 });

        await renderAndExpectSetupPoll({
          isActive: true,
          isWaitingForAgent: true,
          isWaitingForDocuments: false,
        });
      });

      it('waits for nothing once documents exist with memory off', async () => {
        mockUseMemoryEnabled.mockReturnValue(false);
        withCounts({ memories: 0, documents: 3 });

        await renderAndExpectSetupPoll({
          isActive: true,
          isWaitingForAgent: false,
          isWaitingForDocuments: false,
        });
      });

      it('stops waiting for documents after the count failed, so the error toast shows once', async () => {
        mockUseListKi.mockImplementation(() => ({
          ...defaultListKiMock,
          total: 0,
          summary: { total: 0, countsByType: [] },
          error: new Error('Request failed'),
          refetch: mockRefetchDocumentCount,
        }));

        await renderAndExpectSetupPoll({
          isActive: true,
          isWaitingForAgent: false,
          isWaitingForDocuments: false,
        });
      });

      it('is not active on another tab', async () => {
        withCounts({ memories: 0, documents: 0 });

        await renderAndExpectSetupPoll(
          {
            isActive: false,
            isWaitingForAgent: true,
            isWaitingForDocuments: true,
          },
          getAiIndexSettingsPath(aiIndex.id)
        );
      });

      it('reloads only the count queries it waits for', async () => {
        withCounts({ memories: 0, documents: 0 });
        await renderAndExpectSetupPoll({
          isActive: true,
          isWaitingForAgent: true,
          isWaitingForDocuments: true,
        });
        const [{ refetchAgentConnection, refetchDocumentCount }] = mockUseSetupPoll.mock.lastCall;

        refetchDocumentCount();
        expect(mockRefetchDocumentCount).toHaveBeenCalledTimes(1);
        expect(mockRefetchSessionMemory).not.toHaveBeenCalled();

        refetchAgentConnection();
        expect(mockRefetchSessionMemory).toHaveBeenCalledTimes(1);
        expect(mockRefetchDocumentCount).toHaveBeenCalledTimes(1);
      });
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { CONTENT_LIST_TEST_SUBJECTS } from '@kbn/content-list-common';
import { contentListQueryClient } from '@kbn/content-list-provider';
import { createMockLocators, ListPageTestProviders } from '../../test_utils/test_providers';
import { CREATE_WITH_AGENT_INITIAL_PROMPT } from '../../constants';
import { getRulesLocation } from '../../../common/locators/locator_get_location';
import type { RuleApiResponse } from '../../services/rules_api';
import { RulesListPage } from './rules_list_page';

const mockNavigateToUrl = jest.fn();
const mockNavigateToApp = jest.fn();
const mockGetUrlForApp = jest.fn((appId: string, options?: { path?: string }) => {
  const path = options?.path ?? '';
  return `/app/${appId}${path}`;
});
const mockDocTitleChange = jest.fn();
const mockFindItems = jest.fn();

const mockUseSetBreadcrumbs = jest.fn();

jest.mock('../../application/breadcrumb_context', () => ({
  // The page calls this once per render, so its calls count the renders of the page.
  useSetBreadcrumbs: () => {
    mockUseSetBreadcrumbs();
    return jest.fn();
  },
}));

let mockAgentBuilderShow = true;
let mockExperimentalFeaturesEnabled = true;
let mockAlertingV2ExperimentalFeaturesEnabled = true;
let mockCanWriteRules = true;
let mockUnifiedRuleCreationEnabled = false;
const mockOpenChat = jest.fn();
const mockListRuleTemplates = jest.fn();

jest.mock('@kbn/core-di-browser', () => {
  const { UserCapabilities: ActualUserCapabilities } = jest.requireActual(
    '../../services/user_capabilities'
  );
  const { RuleTemplatesApi: ActualRuleTemplatesApi } = jest.requireActual(
    '../../services/rule_templates_api'
  );
  return {
    useService: (token: unknown) => {
      if (token === ActualUserCapabilities) {
        return {
          canWrite: (feature: string) => {
            if (feature === 'rules') return mockCanWriteRules;
            return true;
          },
          canRead: () => true,
          can: () => mockCanWriteRules,
        };
      }

      if (token === ActualRuleTemplatesApi) {
        return { listRuleTemplates: mockListRuleTemplates };
      }

      if (token === Symbol.for('plugin.start.agentBuilder')) {
        return { openChat: mockOpenChat };
      }

      const services: Record<string, unknown> = {
        application: {
          navigateToUrl: mockNavigateToUrl,
          navigateToApp: mockNavigateToApp,
          getUrlForApp: mockGetUrlForApp,
          capabilities: {
            agentBuilder: { show: mockAgentBuilderShow },
          },
        },
        uiSettings: {
          get: (id: string) =>
            id === 'agentBuilder:experimentalFeatures'
              ? mockExperimentalFeaturesEnabled
              : id === 'alerting:v2:experimentalFeatures'
                ? mockAlertingV2ExperimentalFeaturesEnabled
                : undefined,
        },
        featureFlags: {
          useBooleanValue: (flagName: string, fallback: boolean) =>
            flagName === 'alertingV2.unifiedRuleCreation.enabled'
              ? mockUnifiedRuleCreationEnabled
              : fallback,
        },
        chrome: { docTitle: { change: mockDocTitleChange } },
        http: { basePath: { prepend: (p: string) => p } },
        notifications: {
          toasts: { addSuccess: jest.fn(), addError: jest.fn() },
          tours: { isEnabled: () => false },
        },
        docLinks: {
          links: {
            alerting: {
              viewManageRules: 'https://docs.test/view-manage-rules',
            },
          },
        },
      };

      return services[token as string] ?? {};
    },
    CoreStart: (key: string) => key,
  };
});

let latestComposeHistoryBack: (() => void) | undefined;

jest.mock('@kbn/alerting-v2-rule-form', () => {
  const ReactActual = jest.requireActual('react') as typeof import('react');
  return {
    ComposeDiscoverFlyout: ({
      onCreateRule,
      onClose,
      onHistoryBack,
      closeRequestRef,
      builderType,
    }: {
      onCreateRule: (payload: unknown) => void;
      onClose: () => void;
      onHistoryBack: () => void;
      closeRequestRef?: { current: (() => void) | null };
      builderType?: string;
    }) => {
      latestComposeHistoryBack = onHistoryBack;
      ReactActual.useEffect(() => {
        if (!closeRequestRef) {
          return;
        }
        closeRequestRef.current = onClose;
        return () => {
          closeRequestRef.current = null;
        };
      }, [closeRequestRef, onClose]);
      return ReactActual.createElement(
        'button',
        {
          'data-test-subj': 'composeDiscoverFlyout',
          // Both the ES|QL and the builder modes render this flyout, so the mode is exposed.
          'data-builder-type': builderType ?? 'esql',
          onClick: () => onCreateRule({}),
        },
        'Compose Discover flyout'
      );
    },
    RuleBuilderRegistry: class {
      public register() {}
      public has(type: string) {
        return type === 'threshold';
      }
      public get(type: string) {
        return type === 'threshold' ? {} : undefined;
      }
      public getCreateOptions() {
        return [
          {
            type: 'threshold',
            title: 'Threshold rule',
            description: 'Use the query builder to monitor metrics against threshold conditions.',
            iconType: 'chartThreshold',
            order: 10,
            flyoutTitle: 'Create Threshold rule',
            dataTestSubj: 'createThresholdRuleCard',
          },
        ];
      }
    },
    STACKED_FLYOUT_SIZE: 540,
    STACKED_FLYOUT_MIN_WIDTH: 480,
    useEuiFlyoutReregister: () => ({ flyoutKey: 0, reregister: jest.fn() }),
  };
});

jest.mock('./rules_data_source', () => ({
  ...jest.requireActual('./rules_data_source'),
  useRulesDataSource: () => ({
    findItems: mockFindItems,
    // Skip Content List's search debounce so filter/search assertions stay synchronous.
    debounceMs: 0,
  }),
}));

jest.mock('../../hooks/use_fetch_rule_tags', () => ({
  useFetchRuleTags: () => ({ data: ['prod'], isLoading: false, isError: false }),
}));

const mockCreateRuleMutate = jest.fn();
jest.mock('../../hooks/use_create_rule', () => ({
  useCreateRule: () => ({ mutate: mockCreateRuleMutate, isLoading: false }),
}));

let mockClassicRulesAppAccessible = true;
const mockClassicRuleTypeIndex = new Map([
  [
    'observability.rules.custom_threshold',
    {
      id: 'observability.rules.custom_threshold',
      name: 'Custom threshold',
      description: 'Alert when any Observability data type reaches or exceeds a given value.',
      producer: 'observability',
      enabledInLicense: true,
      minimumLicenseRequired: 'basic',
    },
  ],
]);
jest.mock('../../hooks/use_is_classic_rules_app_accessible', () => ({
  useIsClassicRulesAppAccessible: () => mockClassicRulesAppAccessible,
}));
jest.mock('../../hooks/use_classic_rule_types', () => ({
  useClassicRuleTypes: () => ({ ruleTypeIndex: mockClassicRuleTypeIndex, isLoading: false }),
}));

const mockUpdateRuleMutate = jest.fn();
jest.mock('../../hooks/use_update_rule', () => ({
  useUpdateRule: () => ({ mutate: mockUpdateRuleMutate, isLoading: false }),
}));
jest.mock('../../hooks/use_is_action_policies_license_valid', () => ({
  useIsActionPoliciesLicenseValid: () => true,
}));

const mockDeleteMutate = jest.fn();
const mockUseDeleteRule = jest.fn();
jest.mock('../../hooks/use_delete_rule', () => ({
  useDeleteRule: () => mockUseDeleteRule(),
}));

const mockBulkDeleteMutate = jest.fn();
jest.mock('../../hooks/use_bulk_delete_rules', () => ({
  useBulkDeleteRules: () => ({ mutate: mockBulkDeleteMutate, isLoading: false }),
}));

const mockBulkEnableMutate = jest.fn();
const mockBulkDisableMutate = jest.fn();
jest.mock('../../hooks/use_bulk_enable_disable_rules', () => ({
  useBulkEnableRules: () => ({ mutate: mockBulkEnableMutate, isLoading: false }),
  useBulkDisableRules: () => ({ mutate: mockBulkDisableMutate, isLoading: false }),
}));

const mockToggleEnabledMutate = jest.fn();
const mockUseToggleRuleEnabled = jest.fn();
jest.mock('../../hooks/use_toggle_rule_enabled', () => ({
  useToggleRuleEnabled: () => mockUseToggleRuleEnabled(),
}));

const mockRunRuleMutate = jest.fn();
jest.mock('../../hooks/use_run_rule', () => ({
  useRunRule: () => ({ mutate: mockRunRuleMutate, isLoading: false }),
}));

const createRule = (overrides: Partial<RuleApiResponse> = {}): RuleApiResponse =>
  ({
    id: 'rule-1',
    kind: 'alert',
    enabled: true,
    metadata: {
      name: 'Rule One',
      description: 'Monitors log errors',
      tags: ['prod'],
    },
    schedule: { every: '1m' },
    query: { base: 'FROM logs-* | LIMIT 1' },
    time_field: '@timestamp',
    createdBy: 'elastic',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedBy: 'elastic',
    updatedAt: '2026-01-02T03:04:05.000Z',
    ...overrides,
  }) as RuleApiResponse;

const mockRules: RuleApiResponse[] = [
  createRule(),
  createRule({
    id: 'rule-2',
    enabled: false,
    metadata: { name: 'Rule Two', tags: [] as string[] },
    schedule: { every: '5m' },
    query: { base: 'FROM metrics-*' },
  }),
];

const toListItem = (rule: RuleApiResponse) => ({
  id: rule.id,
  title: rule.metadata?.name ?? rule.id,
  description: rule.metadata?.description,
  tags: rule.metadata?.tags,
  rule,
});

const resolveRules = (items: RuleApiResponse[] = mockRules, total = items.length) => {
  mockFindItems.mockResolvedValue({
    items: items.map(toListItem),
    total,
  });
};

const lastFindItemsArgs = () => {
  const { calls } = mockFindItems.mock;
  return calls[calls.length - 1][0];
};

const rowCheckbox = (ruleId: string) => screen.getByTestId(`checkboxSelectRow-${ruleId}`);

const renderPage = () =>
  render(
    <ListPageTestProviders>
      <RulesListPage />
    </ListPageTestProviders>
  );

const waitForRules = async () => {
  await waitFor(() => {
    expect(screen.getByText('Rule One')).toBeInTheDocument();
  });
};

describe('RulesListPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Content List uses a shared QueryClient; clear cached pages between tests.
    contentListQueryClient.clear();
    window.localStorage.clear();
    mockAgentBuilderShow = true;
    mockExperimentalFeaturesEnabled = true;
    mockAlertingV2ExperimentalFeaturesEnabled = true;
    mockCanWriteRules = true;
    mockUnifiedRuleCreationEnabled = false;
    mockClassicRulesAppAccessible = true;
    latestComposeHistoryBack = undefined;
    mockListRuleTemplates.mockResolvedValue({ items: [], total: 0, page: 1, per_page: 10 });
    mockUseDeleteRule.mockReturnValue({
      mutate: mockDeleteMutate,
      isLoading: false,
    });
    mockUseToggleRuleEnabled.mockReturnValue({
      mutate: mockToggleEnabledMutate,
      isLoading: false,
      variables: undefined,
    });
    resolveRules();
  });

  it('does not render a sequence builder entry point in the header', async () => {
    renderPage();
    await waitForRules();

    expect(screen.queryByTestId('createSequenceRuleButton')).not.toBeInTheDocument();
  });

  it('shows an experimental "Build a sequence" card in the create rule flyout', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('createRuleButton'));

    const card = screen.getByTestId('createSequenceRuleCard');
    expect(card).toHaveTextContent('Build a sequence');
    expect(screen.getByTestId('createSequenceRuleExperimentalBadge')).toHaveTextContent(
      'Experimental'
    );
  });

  it('closes the flyout and navigates to the sequence builder when the card is clicked', async () => {
    const locators = createMockLocators();
    render(
      <ListPageTestProviders locators={locators}>
        <RulesListPage />
      </ListPageTestProviders>
    );
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('createRuleButton'));
    fireEvent.click(screen.getByTestId('createSequenceRuleCard'));

    expect(screen.queryByTestId('ruleCreateOptionsFlyout')).not.toBeInTheDocument();
    expect(locators.rulesLocators.navigateSync).toHaveBeenCalledWith({ page: 'sequence_create' });
  });

  it('hides the sequence card when Alerting V2 experimental features are disabled', async () => {
    mockAlertingV2ExperimentalFeaturesEnabled = false;
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('createRuleButton'));

    expect(screen.getByTestId('ruleCreateOptionsFlyout')).toBeInTheDocument();
    expect(screen.queryByTestId('createSequenceRuleCard')).not.toBeInTheDocument();
  });

  it('renders loading state', async () => {
    mockFindItems.mockReturnValue(new Promise(() => {}));
    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId(CONTENT_LIST_TEST_SUBJECTS.toolbarSkeleton)).toBeInTheDocument();
    });
  });

  it('renders rules in the table', async () => {
    renderPage();
    await waitForRules();

    expect(screen.getByText('Rule Two')).toBeInTheDocument();
  });

  it('renders the search bar', async () => {
    renderPage();
    await waitForRules();

    expect(screen.getByPlaceholderText('Search rules')).toBeInTheDocument();
  });

  it('renders description under the rule name when present', async () => {
    renderPage();
    await waitForRules();

    expect(screen.getByText('Monitors log errors')).toBeInTheDocument();
  });

  it('does not render description when not present', async () => {
    renderPage();
    await waitForRules();

    expect(screen.getByText('Monitors log errors')).toBeInTheDocument();
    const ruleTwoRow = screen
      .getAllByRole('row')
      .find((row) => row.textContent?.includes('Rule Two'));
    expect(ruleTwoRow).toBeDefined();
    expect(ruleTwoRow?.textContent).not.toMatch(/Monitors/);
  });

  it('renders the Source column with extracted data source', async () => {
    renderPage();
    await waitForRules();

    expect(screen.getByText('logs-*')).toBeInTheDocument();
    expect(screen.getByText('metrics-*')).toBeInTheDocument();
  });

  it('does not show the empty create state when fetch fails', async () => {
    mockFindItems.mockRejectedValue(new Error('Network error'));
    renderPage();

    await waitFor(() => {
      expect(screen.getByPlaceholderText('Search rules')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('ruleCreateOptionsPanel')).not.toBeInTheDocument();
  });

  it('shows empty state when there are no rules and no active filters', async () => {
    resolveRules([], 0);
    renderPage();

    await waitFor(() => {
      expect(
        screen.getByRole('heading', {
          level: 2,
          name: /no universal rules yet\. let's get started!/i,
        })
      ).toBeInTheDocument();
    });
    expect(screen.queryByTestId('rulesListTable')).not.toBeInTheDocument();
  });

  it('hides the header create controls in the empty state (no rules, no active filters)', async () => {
    resolveRules([], 0);
    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId('createEsqlRuleCard')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('createRuleButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('createRuleButton-secondary-button')).not.toBeInTheDocument();
  });

  it('keeps the header create controls when filters are active even with zero matching rules', async () => {
    mockFindItems.mockImplementation(async ({ filters }: { filters?: { search?: string } }) => {
      if (filters?.search) {
        return { items: [], total: 0 };
      }
      return { items: mockRules.map(toListItem), total: 2 };
    });

    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());

    fireEvent.change(screen.getByPlaceholderText('Search rules'), {
      target: { value: 'nosuchrule' },
    });

    await waitFor(() => {
      expect(lastFindItemsArgs().filters.search).toBe('nosuchrule');
    });

    expect(screen.getByTestId('createRuleButton')).toBeInTheDocument();
    expect(screen.queryByTestId('createEsqlRuleCard')).not.toBeInTheDocument();
  });

  it('opens the flyout from the empty state ES|QL rule card', async () => {
    resolveRules([], 0);
    renderPage();

    await waitFor(() => expect(screen.getByTestId('createEsqlRuleCard')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('createEsqlRuleCard'));

    expect(screen.getByTestId('composeDiscoverFlyout')).toBeInTheDocument();
  });

  it('passes the search term to findItems', async () => {
    renderPage();
    await waitForRules();

    fireEvent.change(screen.getByPlaceholderText('Search rules'), {
      target: { value: 'Rule One' },
    });

    await waitFor(() => {
      expect(lastFindItemsArgs().filters.search).toBe('Rule One');
    });
  });

  it('clearing the search resets the fetch back to an unfiltered list', async () => {
    renderPage();
    await waitForRules();

    const searchInput = screen.getByPlaceholderText('Search rules');

    fireEvent.change(searchInput, { target: { value: 'prod' } });
    await waitFor(() => {
      expect(lastFindItemsArgs().filters.search).toBe('prod');
    });

    fireEvent.change(searchInput, { target: { value: '' } });
    await waitFor(() => {
      expect(lastFindItemsArgs().filters.search ?? '').toBe('');
    });
  });

  it('resets pagination to the first page after a new search', async () => {
    resolveRules(mockRules, 40);
    renderPage();
    await waitForRules();

    const nextPage = await screen.findByTestId('pagination-button-next');
    await waitFor(() => {
      expect(nextPage).not.toBeDisabled();
    });
    fireEvent.click(nextPage);
    await waitFor(() => {
      expect(lastFindItemsArgs().page.index).toBe(1);
    });

    fireEvent.change(screen.getByPlaceholderText('Search rules'), {
      target: { value: 'Rule' },
    });

    await waitFor(() => {
      const args = lastFindItemsArgs();
      expect(args.filters.search).toBe('Rule');
      expect(args.page.index).toBe(0);
    });
  });

  it('renders filter controls', async () => {
    renderPage();
    await waitForRules();

    expect(screen.getByTestId('rulesListStatusFilter')).toBeInTheDocument();
    expect(screen.getByTestId('rulesListTagsFilter')).toBeInTheDocument();
    expect(screen.getByTestId('rulesListKindFilter')).toBeInTheDocument();
  });

  it('does not show an active count on the status filter when nothing is selected', async () => {
    renderPage();
    await waitForRules();

    expect(screen.getByTestId('rulesListStatusFilter')).toHaveTextContent(/^Status$/);
  });

  it('passes status filters to findItems', async () => {
    renderPage();
    await waitForRules();

    fireEvent.click(screen.getByTestId('rulesListStatusFilter'));
    const list = await screen.findByTestId('rulesListStatusFilter-list');
    fireEvent.click(within(list).getByText('Enabled'));

    await waitFor(() => {
      expect(lastFindItemsArgs().filters.enabled).toMatchObject({ include: ['true'] });
    });
  });

  it('passes tags filters to findItems', async () => {
    renderPage();
    await waitForRules();

    fireEvent.click(screen.getByTestId('rulesListTagsFilter'));
    const list = await screen.findByTestId('rulesListTagsFilter-list');
    fireEvent.click(within(list).getByText('prod'));

    await waitFor(() => {
      expect(lastFindItemsArgs().filters.tag).toMatchObject({ include: ['prod'] });
    });
  });

  it('passes kind filters to findItems', async () => {
    renderPage();
    await waitForRules();

    fireEvent.click(screen.getByTestId('rulesListKindFilter'));
    const list = await screen.findByTestId('rulesListKindFilter-list');
    fireEvent.click(within(list).getByText('Events'));

    await waitFor(() => {
      expect(lastFindItemsArgs().filters.kind).toMatchObject({ include: ['signal'] });
    });
  });

  it('passes the template from a ?q=template:"<id>" link to findItems', async () => {
    render(
      <ListPageTestProviders initialEntries={['/?q=template:"nginx-error-rate"']}>
        <RulesListPage />
      </ListPageTestProviders>
    );
    await waitForRules();

    await waitFor(() => {
      expect(lastFindItemsArgs().filters.template).toMatchObject({
        include: ['nginx-error-rate'],
      });
    });
  });

  it.each(['kubernetes_otel-1.2.0-pod.crashloop', 'with space/and:colon', 'quote"and\\slash'])(
    'applies the template filter from the locator link for template id %s',
    async (templateId) => {
      const { path } = getRulesLocation({
        derivedFromTemplateId: templateId,
        host: { app: 'alerting', pathPrefix: '/' },
      });

      render(
        <ListPageTestProviders initialEntries={[path]}>
          <RulesListPage />
        </ListPageTestProviders>
      );
      await waitForRules();

      await waitFor(() => {
        expect(lastFindItemsArgs().filters.template).toMatchObject({ include: [templateId] });
      });
    }
  );

  it.each([
    [['digital-experience']],
    [['digital-experience', 'app:checkout']],
    [['quote"and\\slash']],
  ])('applies the tag filter from the locator link for tags %j', async (tags) => {
    const { path } = getRulesLocation({
      tags,
      host: { app: 'alerting', pathPrefix: '/' },
    });

    render(
      <ListPageTestProviders initialEntries={[path]}>
        <RulesListPage />
      </ListPageTestProviders>
    );
    await waitForRules();

    await waitFor(() => {
      expect(lastFindItemsArgs().filters.tag).toMatchObject({ include: tags });
    });
  });

  it('uses name ascending as the default sort', async () => {
    renderPage();
    await waitForRules();

    expect(lastFindItemsArgs().sort).toEqual({ field: 'name', direction: 'asc' });
  });

  it('toggles name sort direction when the Name header is clicked', async () => {
    renderPage();
    await waitForRules();

    const nameHeader = screen.getByRole('columnheader', { name: /^name$/i });
    fireEvent.click(within(nameHeader).getByRole('button'));

    await waitFor(() => {
      expect(lastFindItemsArgs().sort).toEqual({ field: 'name', direction: 'desc' });
    });
  });

  it('sorts by kind when the Outcome header is clicked', async () => {
    renderPage();
    await waitForRules();

    const kindHeader = screen.getByRole('columnheader', { name: /^outcome$/i });
    fireEvent.click(within(kindHeader).getByRole('button'));

    await waitFor(() => {
      expect(lastFindItemsArgs().sort).toEqual({ field: 'kind', direction: 'asc' });
    });
  });

  it('changes sort parameters when a sortable header is clicked', async () => {
    renderPage();
    await waitForRules();

    const enabledHeader = screen.getByRole('columnheader', { name: /^enabled$/i });
    fireEvent.click(within(enabledHeader).getByRole('button'));

    await waitFor(() => {
      expect(lastFindItemsArgs().sort).toEqual({ field: 'enabled', direction: 'asc' });
    });
  });

  it('toggles sort direction when the same header is clicked twice', async () => {
    renderPage();
    await waitForRules();

    const enabledHeader = screen.getByRole('columnheader', { name: /^enabled$/i });
    fireEvent.click(within(enabledHeader).getByRole('button'));

    await waitFor(() => {
      expect(lastFindItemsArgs().sort).toEqual({ field: 'enabled', direction: 'asc' });
    });

    fireEvent.click(within(enabledHeader).getByRole('button'));

    await waitFor(() => {
      expect(lastFindItemsArgs().sort).toEqual({ field: 'enabled', direction: 'desc' });
    });
  });

  it('opens create rule options in a flyout when create button is clicked', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('createRuleButton'));

    expect(screen.getByTestId('ruleCreateOptionsFlyout')).toBeInTheDocument();
    expect(screen.getByText('ES|QL rule')).toBeInTheDocument();
    expect(mockNavigateToUrl).not.toHaveBeenCalled();
  });

  it('does not show the create rule search when unified rule creation is disabled', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('createRuleButton'));

    expect(screen.getByTestId('ruleCreateOptionsFlyout')).toBeInTheDocument();
    expect(screen.queryByTestId('ruleCreateSearchInput')).not.toBeInTheDocument();
  });

  it('shows the create rule search above the options when unified rule creation is enabled', async () => {
    mockUnifiedRuleCreationEnabled = true;
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('createRuleButton'));

    expect(screen.getByTestId('ruleCreateSearchInput')).toBeInTheDocument();
    expect(screen.getByText('ES|QL rule')).toBeInTheDocument();
  });

  it('sends the typed text to a new side chat conversation and closes the flyout', async () => {
    mockUnifiedRuleCreationEnabled = true;
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('createRuleButton'));

    fireEvent.change(screen.getByTestId('ruleCreateSearchInput'), {
      target: { value: 'alert on cpu' },
    });
    fireEvent.click(await screen.findByTestId('ruleCreateSearchSendToAgent'));

    expect(mockOpenChat).toHaveBeenCalledWith({
      newConversation: true,
      initialMessage: expect.stringContaining('alert on cpu'),
      autoSendInitialMessage: true,
    });
    expect(screen.queryByTestId('ruleCreateOptionsFlyout')).not.toBeInTheDocument();
    expect(mockNavigateToApp).not.toHaveBeenCalled();
  });

  it('makes the create rule search search-only without Agent Builder access', async () => {
    mockUnifiedRuleCreationEnabled = true;
    mockAgentBuilderShow = false;
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('createRuleButton'));

    fireEvent.change(screen.getByTestId('ruleCreateSearchInput'), {
      target: { value: 'alert on cpu' },
    });

    await screen.findAllByText('No matching builders, templates, or Classic rule types');
    expect(screen.queryByTestId('ruleCreateSearchSendToAgent')).not.toBeInTheDocument();
  });

  it('searches Universal options in the create rule flyout and opens the selected flow', async () => {
    mockUnifiedRuleCreationEnabled = true;
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('createRuleButton'));

    fireEvent.change(screen.getByTestId('ruleCreateSearchInput'), {
      target: { value: 'esql' },
    });

    const esqlItem = await screen.findByTestId('ruleCreateSearchItem-universal-esql');
    expect(esqlItem).toHaveTextContent('Write ES|QL query');

    fireEvent.click(esqlItem);

    expect(screen.getByTestId('composeDiscoverFlyout')).toHaveAttribute(
      'data-builder-type',
      'esql'
    );
    await waitFor(() => {
      expect(screen.queryByTestId('ruleCreateSearchItem-universal-esql')).not.toBeInTheDocument();
    });
  });

  it('does not re-render the rules list page while typing in the create rule search', async () => {
    mockUnifiedRuleCreationEnabled = true;
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('createRuleButton'));
    const searchInput = await screen.findByTestId('ruleCreateSearchInput');
    const rendersBeforeTyping = mockUseSetBreadcrumbs.mock.calls.length;

    fireEvent.change(searchInput, { target: { value: 'esql' } });
    await screen.findByTestId('ruleCreateSearchItem-universal-esql');

    expect(mockUseSetBreadcrumbs).toHaveBeenCalledTimes(rendersBeforeTyping);
  });

  it('opens the threshold builder when Threshold is selected from the create rule search', async () => {
    mockUnifiedRuleCreationEnabled = true;
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('createRuleButton'));

    fireEvent.change(screen.getByTestId('ruleCreateSearchInput'), {
      target: { value: 'threshold' },
    });

    fireEvent.click(await screen.findByTestId('ruleCreateSearchItem-universal-threshold'));

    expect(screen.getByTestId('composeDiscoverFlyout')).toHaveAttribute(
      'data-builder-type',
      'threshold'
    );
  });

  it('navigates to the sequence builder when selected from the create rule search', async () => {
    mockUnifiedRuleCreationEnabled = true;
    const locators = createMockLocators();
    render(
      <ListPageTestProviders locators={locators}>
        <RulesListPage />
      </ListPageTestProviders>
    );
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('createRuleButton'));

    fireEvent.change(screen.getByTestId('ruleCreateSearchInput'), {
      target: { value: 'sequence' },
    });

    fireEvent.click(await screen.findByTestId('ruleCreateSearchItem-universal-sequence'));

    expect(screen.queryByTestId('ruleCreateOptionsFlyout')).not.toBeInTheDocument();
    expect(locators.rulesLocators.navigateSync).toHaveBeenCalledWith({ page: 'sequence_create' });
  });

  it('lists matching classic rule types and navigates to the classic create rule page on select', async () => {
    mockUnifiedRuleCreationEnabled = true;

    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('createRuleButton'));

    fireEvent.change(screen.getByTestId('ruleCreateSearchInput'), {
      target: { value: 'threshol' },
    });

    const classicItem = await screen.findByTestId(
      'ruleCreateSearchItem-classic-observability.rules.custom_threshold'
    );
    expect(screen.getByText('Classic rule types')).toBeInTheDocument();
    expect(classicItem).toHaveTextContent('Custom threshold');

    fireEvent.click(classicItem);

    expect(mockNavigateToApp).toHaveBeenCalledWith('rules', {
      path: '/create/observability.rules.custom_threshold',
    });
    await waitFor(() =>
      expect(screen.queryByTestId('ruleCreateOptionsFlyout')).not.toBeInTheDocument()
    );
  });

  it('hides the classic rule types section when the classic rules app is not accessible', async () => {
    mockUnifiedRuleCreationEnabled = true;
    mockClassicRulesAppAccessible = false;

    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('createRuleButton'));

    fireEvent.change(screen.getByTestId('ruleCreateSearchInput'), {
      target: { value: 'threshol' },
    });

    await screen.findByTestId('ruleCreateSearchItem-universal-threshold');
    expect(screen.queryByText('Classic rule types')).not.toBeInTheDocument();
  });

  it('lists matching v2 templates in the search dropdown and installs from the selected template', async () => {
    mockUnifiedRuleCreationEnabled = true;
    mockListRuleTemplates.mockResolvedValue({
      items: [
        {
          id: 'tpl-high-cpu',
          engine: 'v2',
          rule: {
            kind: 'alert',
            metadata: {
              name: 'High CPU utilization',
              description: 'Monitors CPU saturation on hosts',
            },
            schedule: { every: '1m' },
            query: { base: 'FROM metrics-* | LIMIT 1' },
            time_field: '@timestamp',
          },
        },
      ],
      total: 1,
      page: 1,
      per_page: 10,
    });

    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('createRuleButton'));

    fireEvent.change(screen.getByTestId('ruleCreateSearchInput'), {
      target: { value: 'cpu' },
    });

    const templateItem = await screen.findByTestId(
      'ruleCreateSearchItem-universal.templates-tpl-high-cpu'
    );
    expect(screen.getByText('From templates')).toBeInTheDocument();
    expect(templateItem).toHaveTextContent('High CPU utilization');
    expect(templateItem).toHaveTextContent('Monitors CPU saturation on hosts');

    fireEvent.click(templateItem);

    expect(screen.getByTestId('ruleCreateOptionsFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('composeDiscoverFlyout')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('composeDiscoverFlyout'));

    expect(mockCreateRuleMutate).toHaveBeenCalledWith(
      { payload: {}, templateId: 'tpl-high-cpu' },
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
  });

  it('hides the templates section on request failure without affecting other sections', async () => {
    mockUnifiedRuleCreationEnabled = true;
    mockListRuleTemplates.mockRejectedValue(new Error('Forbidden'));

    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('createRuleButton'));

    fireEvent.change(screen.getByTestId('ruleCreateSearchInput'), {
      target: { value: 'threshold' },
    });

    expect(
      await screen.findByTestId('ruleCreateSearchItem-universal-threshold')
    ).toBeInTheDocument();
    await waitFor(() => expect(mockListRuleTemplates).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText('From templates')).not.toBeInTheDocument());
    expect(screen.getByTestId('ruleCreateSearchItem-universal-threshold')).toBeInTheDocument();
  });

  it('closes create rule options flyout without navigating', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('createRuleButton'));
    fireEvent.click(screen.getByTestId('ruleCreateOptionsFlyoutCloseButton'));

    expect(screen.queryByTestId('ruleCreateOptionsFlyout')).not.toBeInTheDocument();
    expect(screen.getByTestId('rulesListTable')).toBeInTheDocument();
    expect(mockNavigateToUrl).not.toHaveBeenCalled();
  });

  it('opens the rule creation flow from the create rule options flyout', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('createRuleButton'));
    fireEvent.click(screen.getByTestId('createEsqlRuleCard'));

    expect(screen.getByTestId('ruleCreateOptionsFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('composeDiscoverFlyout')).toBeInTheDocument();
    expect(mockNavigateToUrl).not.toHaveBeenCalled();
  });

  it('can reopen the ES|QL form after going back to the option picker', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('createRuleButton'));
    fireEvent.click(screen.getByTestId('createEsqlRuleCard'));
    expect(screen.getByTestId('composeDiscoverFlyout')).toBeInTheDocument();

    act(() => {
      latestComposeHistoryBack?.();
    });

    expect(screen.getByTestId('ruleCreateOptionsFlyout')).toBeInTheDocument();
    expect(screen.queryByTestId('composeDiscoverFlyout')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('createEsqlRuleCard'));

    expect(screen.getByTestId('ruleCreateOptionsFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('composeDiscoverFlyout')).toBeInTheDocument();
  });

  it('opens the threshold builder on top of the create rule options flyout', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('createRuleButton'));
    fireEvent.click(screen.getByRole('button', { name: /threshold rule/i }));

    expect(screen.getByTestId('ruleCreateOptionsFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('composeDiscoverFlyout')).toHaveAttribute(
      'data-builder-type',
      'threshold'
    );
  });

  it('stays on the rules list after creating a rule from the flyout', async () => {
    mockCreateRuleMutate.mockImplementationOnce((_payload, options) =>
      options?.onSuccess?.({ id: 'rule-1', metadata: { name: 'Test Rule' } })
    );

    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('createRuleButton'));
    fireEvent.click(screen.getByTestId('createEsqlRuleCard'));
    fireEvent.click(screen.getByTestId('composeDiscoverFlyout'));

    expect(mockCreateRuleMutate).toHaveBeenCalledWith(
      { payload: {} },
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
    expect(screen.queryByTestId('composeDiscoverFlyout')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ruleCreateOptionsFlyout')).not.toBeInTheDocument();
    expect(screen.getByTestId('rulesListTable')).toBeInTheDocument();
    expect(mockNavigateToUrl).not.toHaveBeenCalled();
  });

  it('closes both flyouts when the option picker is dismissed after opening the form', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('createRuleButton')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('createRuleButton'));
    fireEvent.click(screen.getByTestId('createEsqlRuleCard'));

    expect(screen.getByTestId('ruleCreateOptionsFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('composeDiscoverFlyout')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ruleCreateOptionsFlyoutCloseButton'));

    expect(screen.queryByTestId('ruleCreateOptionsFlyout')).not.toBeInTheDocument();
    expect(screen.queryByTestId('composeDiscoverFlyout')).not.toBeInTheDocument();
  });

  it('opens the rule creation flow from the split button dropdown', async () => {
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId('createRuleButton-secondary-button')).toBeInTheDocument()
    );

    fireEvent.click(screen.getByTestId('createRuleButton-secondary-button'));

    await waitFor(() => {
      expect(screen.getByTestId('createEsqlRuleButton')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('createEsqlRuleButton'));

    expect(screen.getByTestId('composeDiscoverFlyout')).toBeInTheDocument();
  });

  it('opens agent chat when "Create with agent" is clicked in the split button dropdown', async () => {
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId('createRuleButton-secondary-button')).toBeInTheDocument()
    );

    fireEvent.click(screen.getByTestId('createRuleButton-secondary-button'));

    await waitFor(() => {
      expect(screen.getByTestId('createWithAgentButton')).toBeInTheDocument();
    });
    expect(
      screen.getByTestId('createWithAgentButton').querySelector('[data-euiicon-type="sparkles"]')
    ).toBeInTheDocument();
    expect(screen.getByTestId('createWithAgentButton')).toHaveTextContent('Create with agent');

    fireEvent.click(screen.getByTestId('createWithAgentButton'));

    expect(mockOpenChat).toHaveBeenCalledWith({
      newConversation: true,
      initialMessage: CREATE_WITH_AGENT_INITIAL_PROMPT,
      autoSendInitialMessage: true,
    });
    expect(mockNavigateToApp).not.toHaveBeenCalled();
  });

  it('still shows Create with AI Agent entry points when experimental features are disabled', async () => {
    mockExperimentalFeaturesEnabled = false;
    mockAlertingV2ExperimentalFeaturesEnabled = false;
    resolveRules([], 0);

    renderPage();

    await waitFor(() => expect(screen.getByTestId('createEsqlRuleCard')).toBeInTheDocument());
    expect(screen.getByTestId('createWithAgentCard')).toBeInTheDocument();
    expect(screen.queryByTestId('createWithAgentExperimentalBadge')).not.toBeInTheDocument();
  });

  it('still shows the populated-list Create with AI Agent menu option when experimental features are disabled', async () => {
    mockExperimentalFeaturesEnabled = false;
    mockAlertingV2ExperimentalFeaturesEnabled = false;
    renderPage();

    await waitFor(() =>
      expect(screen.getByTestId('createRuleButton-secondary-button')).toBeInTheDocument()
    );
    fireEvent.click(screen.getByTestId('createRuleButton-secondary-button'));

    await waitFor(() => expect(screen.getByTestId('createEsqlRuleButton')).toBeInTheDocument());
    expect(screen.getByTestId('createWithAgentButton')).toBeEnabled();
  });

  it('disables the split button agent option (does not hide it) when agent builder is not available', async () => {
    mockAgentBuilderShow = false;

    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId('createRuleButton-secondary-button')).toBeInTheDocument()
    );

    fireEvent.click(screen.getByTestId('createRuleButton-secondary-button'));

    await waitFor(() => {
      expect(screen.getByTestId('createEsqlRuleButton')).toBeInTheDocument();
    });

    const agentButton = screen.getByTestId('createWithAgentButton');
    expect(agentButton).toBeInTheDocument();
    expect(agentButton).toBeDisabled();

    fireEvent.click(agentButton);
    expect(mockNavigateToApp).not.toHaveBeenCalled();
  });

  it('disables the empty state agent card (does not hide it) when agent builder is not available', async () => {
    mockAgentBuilderShow = false;
    resolveRules([], 0);

    renderPage();

    await waitFor(() => expect(screen.getByTestId('createEsqlRuleCard')).toBeInTheDocument());
    const agentCard = screen.getByTestId('createWithAgentCard');
    expect(agentCard).toBeInTheDocument();
    expect(agentCard).toHaveAttribute('aria-disabled', 'true');
  });

  it('shows delete confirmation modal when delete action is clicked', async () => {
    renderPage();
    await waitForRules();

    fireEvent.click(screen.getByTestId('ruleActionsButton-rule-1'));
    fireEvent.click(screen.getByTestId('deleteRule-rule-1'));

    await waitFor(() => {
      expect(screen.getByTestId('deleteRuleConfirmationModal')).toBeInTheDocument();
    });

    expect(screen.getByTestId('deleteRuleConfirmationModal')).toHaveTextContent(/Rule One/);
  });

  it('calls deleteRule mutation when delete is confirmed', async () => {
    renderPage();
    await waitForRules();

    fireEvent.click(screen.getByTestId('ruleActionsButton-rule-1'));
    fireEvent.click(screen.getByTestId('deleteRule-rule-1'));

    await waitFor(() => {
      expect(screen.getByTestId('deleteRuleConfirmationModal')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    expect(mockDeleteMutate).toHaveBeenCalledWith(
      { id: 'rule-1', name: 'Rule One' },
      expect.objectContaining({
        onSettled: expect.any(Function),
      })
    );
  });

  it('renders the Enabled column with switches reflecting each rule state', async () => {
    renderPage();
    await waitForRules();

    expect(screen.getByTestId('ruleEnabledSwitch-rule-1')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('ruleEnabledSwitch-rule-2')).toHaveAttribute('aria-checked', 'false');
  });

  it('calls toggleEnabledMutation when the Enabled switch is clicked', async () => {
    renderPage();
    await waitForRules();

    fireEvent.click(screen.getByTestId('ruleEnabledSwitch-rule-1'));

    expect(mockToggleEnabledMutate).toHaveBeenCalledWith({ id: 'rule-1', enabled: false });
  });

  it('shows "Clone" action in the context menu', async () => {
    renderPage();
    await waitForRules();

    fireEvent.click(screen.getByTestId('ruleActionsButton-rule-1'));

    await waitFor(() => {
      expect(screen.getByTestId('cloneRule-rule-1')).toHaveTextContent('Clone');
    });
  });

  it('opens the clone flyout when clone is clicked', async () => {
    renderPage();
    await waitForRules();

    fireEvent.click(screen.getByTestId('ruleActionsButton-rule-1'));
    fireEvent.click(screen.getByTestId('cloneRule-rule-1'));

    expect(screen.getByTestId('composeDiscoverFlyout')).toBeInTheDocument();
  });

  describe('selection', () => {
    it('renders selection checkboxes for each row', async () => {
      renderPage();
      await waitForRules();

      expect(rowCheckbox('rule-1')).toBeInTheDocument();
      expect(rowCheckbox('rule-2')).toBeInTheDocument();
    });

    it('does not show selected count or clear button when no rules are selected', async () => {
      renderPage();
      await waitForRules();

      expect(screen.queryByTestId('bulkActionsButton')).not.toBeInTheDocument();
      expect(screen.queryByTestId('clearSelectionButton')).not.toBeInTheDocument();
    });

    it('shows selected count when rules are selected', async () => {
      renderPage();
      await waitForRules();

      fireEvent.click(rowCheckbox('rule-1'));

      await waitFor(() => {
        expect(screen.getByTestId('bulkActionsButton')).toBeInTheDocument();
        expect(screen.getByTestId('bulkActionsButton')).toHaveTextContent('1 Selected');
      });
    });

    it('shows clear selection button when rules are selected', async () => {
      renderPage();
      await waitForRules();

      fireEvent.click(rowCheckbox('rule-1'));

      await waitFor(() => {
        expect(screen.getByTestId('clearSelectionButton')).toBeInTheDocument();
      });
    });

    it('updates selected count when selecting multiple rules', async () => {
      renderPage();
      await waitForRules();

      fireEvent.click(rowCheckbox('rule-1'));
      fireEvent.click(rowCheckbox('rule-2'));

      await waitFor(() => {
        expect(screen.getByTestId('bulkActionsButton')).toHaveTextContent('2 Selected');
      });
    });

    it('clears selection when clear button is clicked', async () => {
      renderPage();
      await waitForRules();

      fireEvent.click(rowCheckbox('rule-1'));

      await waitFor(() => {
        expect(screen.getByTestId('bulkActionsButton')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('clearSelectionButton'));

      await waitFor(() => {
        expect(screen.queryByTestId('bulkActionsButton')).not.toBeInTheDocument();
        expect(screen.queryByTestId('clearSelectionButton')).not.toBeInTheDocument();
      });
    });

    it('selects all rules on the page when header checkbox is clicked', async () => {
      renderPage();
      await waitForRules();

      fireEvent.click(screen.getByTestId('selectAllRulesOnPage'));

      await waitFor(() => {
        expect(screen.getByTestId('bulkActionsButton')).toHaveTextContent('2 Selected');
      });
    });

    it('folds deselected rows into a NOT exclusion under select-all', async () => {
      resolveRules(mockRules, 40);
      renderPage();
      await waitForRules();

      fireEvent.click(rowCheckbox('rule-1'));
      fireEvent.click(await screen.findByTestId('selectAllRulesButton'));

      await waitFor(() => {
        expect(screen.getByTestId('bulkActionsButton')).toHaveTextContent('40 Selected');
      });

      fireEvent.click(rowCheckbox('rule-1'));

      await waitFor(() => {
        expect(screen.getByTestId('bulkActionsButton')).toHaveTextContent('39 Selected');
      });

      fireEvent.click(screen.getByTestId('bulkActionsButton'));
      fireEvent.click(await screen.findByTestId('bulkEnableRules'));

      expect(mockBulkEnableMutate).toHaveBeenCalledWith(
        {
          mode: 'by_query',
          filter: 'NOT (id: "rule-1")',
        },
        expect.objectContaining({ onSuccess: expect.any(Function) })
      );
    });

    it('keeps select-all selection after pagination', async () => {
      const page2 = [
        createRule({
          id: 'rule-3',
          metadata: { name: 'Rule Three', tags: [] as string[] },
        }),
        createRule({
          id: 'rule-4',
          metadata: { name: 'Rule Four', tags: [] as string[] },
        }),
      ];

      mockFindItems.mockImplementation(async ({ page }: { page: { index: number } }) => {
        const items = page.index === 0 ? mockRules : page2;
        return { items: items.map(toListItem), total: 40 };
      });

      renderPage();
      await waitForRules();

      fireEvent.click(rowCheckbox('rule-1'));
      fireEvent.click(await screen.findByTestId('selectAllRulesButton'));

      await waitFor(() => {
        expect(screen.getByTestId('bulkActionsButton')).toHaveTextContent('40 Selected');
      });

      fireEvent.click(await screen.findByTestId('pagination-button-next'));

      await waitFor(() => {
        expect(screen.getByText('Rule Three')).toBeInTheDocument();
      });

      expect(screen.getByTestId('bulkActionsButton')).toHaveTextContent('40 Selected');
      expect(rowCheckbox('rule-3')).toBeChecked();
      expect(rowCheckbox('rule-4')).toBeChecked();
    });
  });

  describe('when the user only has read privilege', () => {
    beforeEach(() => {
      mockCanWriteRules = false;
    });

    it('hides the header create controls even when rules exist', async () => {
      renderPage();
      await waitForRules();

      expect(screen.getByTestId('rulesListTable')).toBeInTheDocument();
      expect(screen.queryByTestId('createRuleButton')).not.toBeInTheDocument();
    });

    it('shows a read-only empty prompt (not the create panel) when there are no rules', async () => {
      resolveRules([], 0);
      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId('rulesListReadOnlyEmpty')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('createEsqlRuleCard')).not.toBeInTheDocument();
    });

    it('hides row selection and quick edit', async () => {
      renderPage();
      await waitForRules();

      expect(screen.queryByTestId('selectAllRulesOnPage')).not.toBeInTheDocument();
      expect(screen.queryByTestId('checkboxSelectRow-rule-1')).not.toBeInTheDocument();
      expect(screen.queryByTestId('quickEditRule-rule-1')).not.toBeInTheDocument();
    });

    it('hides the enabled switch and shows a read-only status badge instead', async () => {
      renderPage();
      await waitForRules();

      expect(screen.queryByTestId('ruleEnabledSwitch-rule-1')).not.toBeInTheDocument();
      expect(screen.getByTestId('ruleEnabledBadge-rule-1')).toHaveTextContent('Enabled');
    });
  });

  describe('bulk actions menu', () => {
    const selectFirstRuleAndOpenMenu = async () => {
      renderPage();
      await waitForRules();

      fireEvent.click(rowCheckbox('rule-1'));

      await waitFor(() => {
        expect(screen.getByTestId('bulkActionsButton')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('bulkActionsButton'));
    };

    it('opens context menu with enable, disable, and delete options', async () => {
      await selectFirstRuleAndOpenMenu();

      await waitFor(() => {
        expect(screen.getByTestId('bulkEnableRules')).toBeInTheDocument();
        expect(screen.getByTestId('bulkDisableRules')).toBeInTheDocument();
        expect(screen.getByTestId('bulkDeleteRules')).toBeInTheDocument();
      });
    });

    it('shows bulk delete confirmation modal when delete is clicked', async () => {
      await selectFirstRuleAndOpenMenu();

      await waitFor(() => {
        expect(screen.getByTestId('bulkDeleteRules')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('bulkDeleteRules'));

      await waitFor(() => {
        expect(screen.getByTestId('deleteRuleConfirmationModal')).toBeInTheDocument();
        expect(screen.getByTestId('deleteRuleConfirmationModal')).toHaveTextContent(/1 rule/);
      });

      expect(mockBulkDeleteMutate).not.toHaveBeenCalled();
    });

    it('calls bulkDeleteRules when bulk delete is confirmed', async () => {
      await selectFirstRuleAndOpenMenu();

      await waitFor(() => {
        expect(screen.getByTestId('bulkDeleteRules')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('bulkDeleteRules'));

      await waitFor(() => {
        expect(screen.getByTestId('deleteRuleConfirmationModal')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      expect(mockBulkDeleteMutate).toHaveBeenCalledWith(
        { mode: 'by_ids', ids: ['rule-1'] },
        expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) })
      );
    });

    it('dismisses bulk delete modal on cancel', async () => {
      await selectFirstRuleAndOpenMenu();

      await waitFor(() => {
        expect(screen.getByTestId('bulkDeleteRules')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('bulkDeleteRules'));

      await waitFor(() => {
        expect(screen.getByTestId('deleteRuleConfirmationModal')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByText('Cancel'));

      await waitFor(() => {
        expect(screen.queryByTestId('deleteRuleConfirmationModal')).not.toBeInTheDocument();
      });
    });

    it('calls bulkEnableRules with selected ids when enable is clicked', async () => {
      await selectFirstRuleAndOpenMenu();

      await waitFor(() => {
        expect(screen.getByTestId('bulkEnableRules')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('bulkEnableRules'));

      expect(mockBulkEnableMutate).toHaveBeenCalledWith(
        { mode: 'by_ids', ids: ['rule-1'] },
        expect.objectContaining({ onSuccess: expect.any(Function) })
      );
    });

    it('calls bulkDisableRules with selected ids when disable is clicked', async () => {
      await selectFirstRuleAndOpenMenu();

      await waitFor(() => {
        expect(screen.getByTestId('bulkDisableRules')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('bulkDisableRules'));

      expect(mockBulkDisableMutate).toHaveBeenCalledWith(
        { mode: 'by_ids', ids: ['rule-1'] },
        expect.objectContaining({ onSuccess: expect.any(Function) })
      );
    });

    it('shows correct count in bulk delete modal when multiple rules are selected', async () => {
      renderPage();
      await waitForRules();

      fireEvent.click(rowCheckbox('rule-1'));
      fireEvent.click(rowCheckbox('rule-2'));

      await waitFor(() => {
        expect(screen.getByTestId('bulkActionsButton')).toHaveTextContent('2 Selected');
      });

      fireEvent.click(screen.getByTestId('bulkActionsButton'));

      await waitFor(() => {
        expect(screen.getByTestId('bulkDeleteRules')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('bulkDeleteRules'));

      await waitFor(() => {
        expect(screen.getByTestId('deleteRuleConfirmationModal')).toHaveTextContent(/2 rules/);
      });

      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      expect(mockBulkDeleteMutate).toHaveBeenCalledWith(
        { mode: 'by_ids', ids: expect.arrayContaining(['rule-1', 'rule-2']) },
        expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) })
      );
    });

    it('closes the popover after clicking a bulk action', async () => {
      await selectFirstRuleAndOpenMenu();

      await waitFor(() => {
        expect(screen.getByTestId('bulkEnableRules')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('bulkEnableRules'));

      await waitFor(() => {
        expect(screen.queryByTestId('bulkEnableRules')).not.toBeInTheDocument();
      });
    });
  });
});

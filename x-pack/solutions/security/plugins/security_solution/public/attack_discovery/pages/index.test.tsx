/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mockCasesContext } from '@kbn/cases-plugin/public/mocks/mock_cases_context';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import { createFilterManagerMock } from '@kbn/data-plugin/public/query/filter_manager/filter_manager.mock';
import { UpsellingService } from '@kbn/security-solution-upselling/service';
import { Router } from '@kbn/shared-ux-router';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import useLocalStorage from 'react-use/lib/useLocalStorage';

import { TestProviders } from '../../common/mock';
import { ATTACK_DISCOVERY_PATH } from '../../../common/constants';
import { mockHistory } from '../../common/utils/route/mocks';
import { useSpaceId } from '../../common/hooks/use_space_id';
import { AttackDiscoveryPage } from '.';
import { mockTimelines } from '../../common/mock/mock_timelines_plugin';
import { UpsellingProvider } from '../../common/components/upselling_provider';
import { mockFindAnonymizationFieldsResponse } from './mock/mock_find_anonymization_fields_response';
import {
  getMockUseAttackDiscoveriesWithCachedAttackDiscoveries,
  getMockUseAttackDiscoveriesWithNoAttackDiscoveriesLoading,
} from './mock/mock_use_attack_discovery';
import { ATTACK_DISCOVERY_PAGE_TITLE } from './page_title/translations';
import { useAttackDiscovery } from './use_attack_discovery';
import { useLoadConnectors } from '@kbn/elastic-assistant/impl/connectorland/use_load_connectors';

const mockConnectors: unknown[] = [
  {
    id: 'test-id',
    name: 'OpenAI connector',
    actionTypeId: '.gen-ai',
  },
];

// Mock feature flags to ensure attackDiscoveryAlertsEnabled is false for legacy code path tests
jest.mock('./use_kibana_feature_flags', () => ({
  useKibanaFeatureFlags: () => ({ attackDiscoveryAlertsEnabled: false }),
}));

jest.mock('react-use/lib/useLocalStorage', () =>
  jest.fn().mockImplementation((key, defaultValue) => {
    // Return different values based on the localStorage key
    if (key.includes('START_LOCAL_STORAGE_KEY')) {
      return ['now-24h', jest.fn()];
    }
    if (key.includes('END_LOCAL_STORAGE_KEY')) {
      return ['now', jest.fn()];
    }
    if (key.includes('CONNECTOR_ID_LOCAL_STORAGE_KEY')) {
      return ['test-id', jest.fn()];
    }
    // For other keys, return the default value or 'test-id'
    return [defaultValue || 'test-id', jest.fn()];
  })
);
jest.mock('../../common/hooks/use_space_id', () => ({
  useSpaceId: jest.fn(),
}));
jest.mock('react-use/lib/useSessionStorage', () =>
  jest.fn().mockReturnValue([undefined, jest.fn()])
);

jest.mock(
  '@kbn/elastic-assistant/impl/assistant/api/anonymization_fields/use_fetch_anonymization_fields',
  () => ({
    useFetchAnonymizationFields: jest.fn(() => mockFindAnonymizationFieldsResponse),
  })
);

jest.mock('@kbn/elastic-assistant/impl/connectorland/use_load_connectors', () => ({
  useLoadConnectors: jest.fn(() => ({
    isFetched: true,
    data: mockConnectors,
  })),
}));

jest.mock(
  '@kbn/elastic-assistant/impl/connectorland/connector_selector_inline/connector_selector_inline',
  () => ({
    ConnectorSelectorInline: () => null,
  })
);

jest.mock('../../common/links', () => ({
  useLinkInfo: jest.fn().mockReturnValue({
    capabilities: ['siemV2.show'],
    globalNavPosition: 4,
    globalSearchKeywords: ['Attack discovery'],
    id: 'attack_discovery',
    path: '/attack_discovery',
    title: 'Attack discovery',
  }),
}));

jest.mock('./use_attack_discovery', () => ({
  useAttackDiscovery: jest.fn().mockReturnValue({
    approximateFutureTime: null,
    attackDiscoveries: [],
    cachedAttackDiscoveries: {},
    didInitialFetch: true,
    fetchAttackDiscoveries: jest.fn(),
    failureReason: null,
    generationIntervals: undefined,
    isLoading: false,
    isLoadingPost: false,
    lastUpdated: null,
    replacements: {},
  }),
}));

const mockFilterManager = createFilterManagerMock();

const mockDataViewsService = dataViewPluginMocks.createStartContract();

const mockUpselling = new UpsellingService();

jest.mock('../../common/lib/kibana', () => {
  const original = jest.requireActual('../../common/lib/kibana');

  return {
    ...original,
    useKibana: () => ({
      services: {
        application: {
          capabilities: {
            siemV2: { crud_alerts: true, read_alerts: true },
          },
          navigateToUrl: jest.fn(),
        },
        cases: {
          helpers: {
            canUseCases: jest.fn().mockReturnValue({
              all: true,
              connectors: true,
              create: true,
              delete: true,
              push: true,
              read: true,
              settings: true,
              update: true,
            }),
          },
          hooks: {
            useCasesAddToExistingCase: jest.fn(),
            useCasesAddToExistingCaseModal: jest.fn().mockReturnValue({ open: jest.fn() }),
            useCasesAddToNewCaseFlyout: jest.fn(),
          },
          ui: { getCasesContext: mockCasesContext },
        },
        data: {
          query: {
            filterManager: mockFilterManager,
          },
        },
        dataViews: mockDataViewsService,
        docLinks: {
          links: {
            siemV2: {
              privileges: 'link',
            },
          },
        },
        featureFlags: {
          getBooleanValue: jest.fn().mockReturnValue(false), // legacy view enabled
        },
        notifications: jest.fn().mockReturnValue({
          addError: jest.fn(),
          addSuccess: jest.fn(),
          addWarning: jest.fn(),
          remove: jest.fn(),
        }),
        sessionView: {
          getSessionView: jest.fn(() => <div />),
        },
        storage: {
          get: jest.fn(),
          set: jest.fn(),
        },
        theme: {
          getTheme: jest.fn().mockReturnValue({ darkMode: false }),
        },
        timelines: { ...mockTimelines },
        triggersActionsUi: {
          alertsTableConfigurationRegistry: {},
          getAlertsStateTable: () => <></>,
        },
        uiSettings: {
          get: jest.fn(),
        },
      },
    }),
    useToasts: jest.fn().mockReturnValue({
      addError: jest.fn(),
      addSuccess: jest.fn(),
      addWarning: jest.fn(),
      addInfo: jest.fn(),
      remove: jest.fn(),
    }),
    useUiSetting$: jest.fn().mockReturnValue([]),
  };
});

const historyMock = {
  ...mockHistory,
  location: {
    hash: '',
    pathname: ATTACK_DISCOVERY_PATH,
    search: '',
    state: '',
  },
};

describe('AttackDiscovery', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    (useLoadConnectors as jest.Mock).mockReturnValue({
      isFetched: true,
      data: mockConnectors,
    });
  });

  describe('page layout', () => {
    beforeEach(() => {
      render(
        <TestProviders>
          <Router history={historyMock}>
            <UpsellingProvider upsellingService={mockUpselling}>
              <AttackDiscoveryPage />
            </UpsellingProvider>
          </Router>
        </TestProviders>
      );
    });

    it('renders the expected page title', () => {
      expect(screen.getByTestId('attackDiscoveryPageTitle')).toHaveTextContent(
        ATTACK_DISCOVERY_PAGE_TITLE
      );
    });

    it('renders the header', () => {
      expect(screen.getByTestId('header')).toBeInTheDocument();
    });
  });

  describe('when there are no attack discoveries', () => {
    beforeEach(() => {
      render(
        <TestProviders>
          <Router history={historyMock}>
            <UpsellingProvider upsellingService={mockUpselling}>
              <AttackDiscoveryPage />
            </UpsellingProvider>
          </Router>
        </TestProviders>
      );
    });

    it('does NOT render the animated logo', () => {
      expect(screen.queryByTestId('animatedLogo')).toBeNull();
    });

    it('does NOT render the summary', () => {
      expect(screen.queryByTestId('summary')).toBeNull();
    });

    it('does NOT render the loading callout', () => {
      expect(screen.queryByTestId('loadingCallout')).toBeNull();
    });

    it('renders the empty prompt', () => {
      expect(screen.getByTestId('emptyPrompt')).toBeInTheDocument();
    });

    it('does NOT render attack discoveries', () => {
      expect(screen.queryAllByTestId('attackDiscovery')).toHaveLength(0);
    });

    it('does NOT render the upgrade call to action', () => {
      expect(screen.queryByTestId('upgrade')).toBeNull();
    });
  });

  describe('when connectors are configured and didInitialFetch is false', () => {
    beforeEach(() => {
      (useAttackDiscovery as jest.Mock).mockReturnValue({
        approximateFutureTime: null,
        attackDiscoveries: [],
        cachedAttackDiscoveries: {},
        didInitialFetch: false, // <-- didInitialFetch is false
        fetchAttackDiscoveries: jest.fn(),
        failureReason: null,
        generationIntervals: undefined,
        isLoading: false,
        isLoadingPost: false,
        lastUpdated: null,
        replacements: {},
      });

      render(
        <TestProviders>
          <Router history={historyMock}>
            <UpsellingProvider upsellingService={mockUpselling}>
              <AttackDiscoveryPage />
            </UpsellingProvider>
          </Router>
        </TestProviders>
      );
    });

    it('renders the animated logo, because connectors are configured and the initial fetch is pending', () => {
      expect(screen.getByTestId('animatedLogo')).toBeInTheDocument();
    });

    it('does NOT render the summary', () => {
      expect(screen.queryByTestId('summary')).toBeNull();
    });

    it('does NOT render the loading callout', () => {
      expect(screen.queryByTestId('loadingCallout')).toBeNull();
    });

    it('does NOT render the empty prompt', () => {
      expect(screen.queryByTestId('emptyPrompt')).toBeNull();
    });

    it('does NOT render attack discoveries', () => {
      expect(screen.queryAllByTestId('attackDiscovery')).toHaveLength(0);
    });

    it('does NOT render the upgrade call to action', () => {
      expect(screen.queryByTestId('upgrade')).toBeNull();
    });
  });

  describe('when multiple connectors are configured, none was previously selected, and didInitialFetch is false', () => {
    // At least two connectors are required for this scenario, to distinguish
    // "auto-select the first connector" from the single-connector auto-select case:
    const multipleMockConnectors: unknown[] = [
      {
        id: 'mock-connector-1',
        name: 'OpenAI connector 1',
        actionTypeId: '.gen-ai',
      },
      {
        id: 'mock-connector-2',
        name: 'OpenAI connector 2',
        actionTypeId: '.gen-ai',
      },
    ];

    beforeEach(() => {
      (useLoadConnectors as jest.Mock).mockReturnValue({
        isFetched: true,
        data: multipleMockConnectors, // <-- multiple connectors, none previously selected
      });

      (useLocalStorage as jest.Mock).mockReturnValue([undefined, jest.fn()]); // <-- no cached connectorId

      (useAttackDiscovery as jest.Mock).mockReturnValue({
        approximateFutureTime: null,
        attackDiscoveries: [],
        cachedAttackDiscoveries: {},
        didInitialFetch: false, // <-- didInitialFetch is false
        fetchAttackDiscoveries: jest.fn(),
        failureReason: null,
        generationIntervals: undefined,
        isLoading: false,
        isLoadingPost: false,
        lastUpdated: null,
        replacements: {},
      });

      render(
        <TestProviders>
          <Router history={historyMock}>
            <UpsellingProvider upsellingService={mockUpselling}>
              <AttackDiscoveryPage />
            </UpsellingProvider>
          </Router>
        </TestProviders>
      );
    });

    it('defaults to the first (highest-priority) connector when none is selected', () => {
      const lastCallArgs = (useAttackDiscovery as jest.Mock).mock.calls.at(-1)?.[0];

      expect(lastCallArgs.connectorId).toBe('mock-connector-1');
    });

    it('renders the animated logo, because the first connector is automatically selected', () => {
      expect(screen.getByTestId('animatedLogo')).toBeInTheDocument();
    });

    it('does NOT render the summary', () => {
      expect(screen.queryByTestId('summary')).toBeNull();
    });

    it('does NOT render the loading callout', () => {
      expect(screen.queryByTestId('loadingCallout')).toBeNull();
    });

    it('does NOT render the empty prompt', () => {
      expect(screen.queryByTestId('emptyPrompt')).toBeNull();
    });

    it('does NOT render attack discoveries', () => {
      expect(screen.queryAllByTestId('attackDiscovery')).toHaveLength(0);
    });

    it('does NOT render the upgrade call to action', () => {
      expect(screen.queryByTestId('upgrade')).toBeNull();
    });
  });

  describe('when multiple connectors are configured and a connectorId is already selected', () => {
    const multipleMockConnectors: unknown[] = [
      {
        id: 'mock-connector-1',
        name: 'OpenAI connector 1',
        actionTypeId: '.gen-ai',
      },
      {
        id: 'mock-connector-2',
        name: 'OpenAI connector 2',
        actionTypeId: '.gen-ai',
      },
    ];

    beforeEach(() => {
      (useLoadConnectors as jest.Mock).mockReturnValue({
        isFetched: true,
        data: multipleMockConnectors,
      });

      // <-- an existing selection should never be overridden:
      (useLocalStorage as jest.Mock).mockReturnValue(['mock-connector-2', jest.fn()]);

      render(
        <TestProviders>
          <Router history={historyMock}>
            <UpsellingProvider upsellingService={mockUpselling}>
              <AttackDiscoveryPage />
            </UpsellingProvider>
          </Router>
        </TestProviders>
      );
    });

    it('does not override an existing selected connectorId', () => {
      const lastCallArgs = (useAttackDiscovery as jest.Mock).mock.calls.at(-1)?.[0];

      expect(lastCallArgs.connectorId).toBe('mock-connector-2');
    });
  });

  describe('when connectors are NOT configured and didInitialFetch is false', () => {
    beforeEach(() => {
      (useLoadConnectors as jest.Mock).mockReturnValue({
        isFetched: true,
        data: [], // <-- connectors are NOT configured
      });

      (useAttackDiscovery as jest.Mock).mockReturnValue({
        approximateFutureTime: null,
        attackDiscoveries: [],
        cachedAttackDiscoveries: {},
        didInitialFetch: false, // <-- didInitialFetch is false
        fetchAttackDiscoveries: jest.fn(),
        failureReason: null,
        generationIntervals: undefined,
        isLoading: false,
        isLoadingPost: false,
        lastUpdated: null,
        replacements: {},
      });

      render(
        <TestProviders>
          <Router history={historyMock}>
            <UpsellingProvider upsellingService={mockUpselling}>
              <AttackDiscoveryPage />
            </UpsellingProvider>
          </Router>
        </TestProviders>
      );
    });

    it('does NOT render the animated logo, because connectors are NOT configured', () => {
      expect(screen.queryByTestId('animatedLogo')).toBeNull();
    });

    it('does NOT render the summary', () => {
      expect(screen.queryByTestId('summary')).toBeNull();
    });

    it('does NOT render the loading callout', () => {
      expect(screen.queryByTestId('loadingCallout')).toBeNull();
    });

    it('does NOT render the empty prompt', () => {
      expect(screen.queryByTestId('emptyPrompt')).toBeNull();
    });

    it('does NOT render attack discoveries', () => {
      expect(screen.queryAllByTestId('attackDiscovery')).toHaveLength(0);
    });

    it('does NOT render the upgrade call to action', () => {
      expect(screen.queryByTestId('upgrade')).toBeNull();
    });
  });

  describe('when there are attack discoveries', () => {
    const mockUseAttackDiscoveriesResults = getMockUseAttackDiscoveriesWithCachedAttackDiscoveries(
      jest.fn()
    );
    const { attackDiscoveries } = mockUseAttackDiscoveriesResults;

    beforeEach(() => {
      (useAttackDiscovery as jest.Mock).mockReturnValue(mockUseAttackDiscoveriesResults);

      render(
        <TestProviders>
          <Router history={historyMock}>
            <UpsellingProvider upsellingService={mockUpselling}>
              <AttackDiscoveryPage />
            </UpsellingProvider>
          </Router>
        </TestProviders>
      );
    });

    it('does NOT render the animated logo', () => {
      expect(screen.queryByTestId('animatedLogo')).toBeNull();
    });

    it('renders the summary', () => {
      expect(screen.getByTestId('summary')).toBeInTheDocument();
    });

    it('does NOT render the loading callout', () => {
      expect(screen.queryByTestId('loadingCallout')).toBeNull();
    });

    it('renders the expected number of attack discoveries', async () => {
      const panels = screen.getAllByTestId(/^attackDiscoveryPanel-/);

      expect(panels).toHaveLength(attackDiscoveries.length);
    });

    it('does NOT render the empty prompt', () => {
      expect(screen.queryByTestId('emptyPrompt')).toBeNull();
    });

    it('does NOT render the upgrade call to action', () => {
      expect(screen.queryByTestId('upgrade')).toBeNull();
    });
  });

  describe('space isolation', () => {
    const renderPage = () =>
      render(
        <TestProviders>
          <Router history={historyMock}>
            <UpsellingProvider upsellingService={mockUpselling}>
              <AttackDiscoveryPage />
            </UpsellingProvider>
          </Router>
        </TestProviders>
      );

    const getStorageKeys = () =>
      (useLocalStorage as jest.Mock).mock.calls
        .map(([key]: [string]) => key)
        .filter((key: string) => key.startsWith('elasticAssistantDefault.attackDiscovery.'));

    it('scopes every persisted setting to the current space so other spaces do not see it', () => {
      (useSpaceId as jest.Mock).mockReturnValue('custom-space');

      renderPage();

      const keys = getStorageKeys();
      expect(new Set(keys).size).toBe(6);
      expect(keys.every((key: string) => key.endsWith('.custom-space'))).toBe(true);
    });

    it('uses different storage keys in different spaces', () => {
      (useSpaceId as jest.Mock).mockReturnValue('default');
      renderPage();
      const defaultSpaceKeys = getStorageKeys();

      (useLocalStorage as jest.Mock).mockClear();
      (useSpaceId as jest.Mock).mockReturnValue('custom-space');
      renderPage();
      const customSpaceKeys = getStorageKeys();

      expect(customSpaceKeys.filter((key: string) => defaultSpaceKeys.includes(key))).toEqual([]);
    });

    it('uses the default space keys until the space id has resolved', () => {
      (useSpaceId as jest.Mock).mockReturnValue(undefined);

      renderPage();

      expect(getStorageKeys().every((key: string) => key.endsWith('.default'))).toBe(true);
    });

    it('selects the connector saved for the new space when the space id resolves', () => {
      (useSpaceId as jest.Mock).mockReturnValue(undefined);
      (useLocalStorage as jest.Mock).mockImplementation((key: string) => {
        if (key.includes('connectorId')) {
          return [
            key.endsWith('.custom-space') ? 'custom-connector' : 'default-connector',
            jest.fn(),
          ];
        }
        return [undefined, jest.fn()];
      });
      (useLoadConnectors as jest.Mock).mockReturnValue({
        isFetched: true,
        data: [
          { id: 'default-connector', name: 'A', actionTypeId: '.inference' },
          { id: 'custom-connector', name: 'B', actionTypeId: '.inference' },
        ],
      });

      const { rerender } = renderPage();
      expect(useAttackDiscovery).toHaveBeenLastCalledWith(
        expect.objectContaining({ connectorId: 'default-connector' })
      );

      (useSpaceId as jest.Mock).mockReturnValue('custom-space');
      rerender(
        <TestProviders>
          <Router history={historyMock}>
            <UpsellingProvider upsellingService={mockUpselling}>
              <AttackDiscoveryPage />
            </UpsellingProvider>
          </Router>
        </TestProviders>
      );

      expect(useAttackDiscovery).toHaveBeenLastCalledWith(
        expect.objectContaining({ connectorId: 'custom-connector' })
      );
    });

    it('falls back to the highest-priority connector when the new space has no saved connector', () => {
      (useSpaceId as jest.Mock).mockReturnValue(undefined);
      (useLocalStorage as jest.Mock).mockImplementation((key: string) => {
        if (key.includes('connectorId')) {
          return [key.endsWith('.custom-space') ? undefined : 'mock-connector-2', jest.fn()];
        }
        return [undefined, jest.fn()];
      });
      (useLoadConnectors as jest.Mock).mockReturnValue({
        isFetched: true,
        data: [
          { id: 'mock-connector-1', name: 'A', actionTypeId: '.inference' },
          { id: 'mock-connector-2', name: 'B', actionTypeId: '.inference' },
        ],
      });

      const { rerender } = renderPage();
      expect(useAttackDiscovery).toHaveBeenLastCalledWith(
        expect.objectContaining({ connectorId: 'mock-connector-2' })
      );

      (useSpaceId as jest.Mock).mockReturnValue('custom-space');
      rerender(
        <TestProviders>
          <Router history={historyMock}>
            <UpsellingProvider upsellingService={mockUpselling}>
              <AttackDiscoveryPage />
            </UpsellingProvider>
          </Router>
        </TestProviders>
      );

      expect(useAttackDiscovery).toHaveBeenLastCalledWith(
        expect.objectContaining({ connectorId: 'mock-connector-1' })
      );
    });
  });

  describe('Alerts filtering feature', () => {
    let fetchAttackDiscoveriesMock: jest.Mock;
    beforeEach(() => {
      fetchAttackDiscoveriesMock = jest.fn();
      (useAttackDiscovery as jest.Mock).mockReturnValue({
        ...getMockUseAttackDiscoveriesWithCachedAttackDiscoveries(fetchAttackDiscoveriesMock),
      });

      // Override the localStorage mock to return proper values for this test
      (useLocalStorage as jest.Mock).mockImplementation((key: string) => {
        if (key.includes('attackDiscovery.start')) {
          return ['now-24h', jest.fn()];
        }
        if (key.includes('attackDiscovery.end')) {
          return ['now', jest.fn()];
        }
        if (key.includes('attackDiscovery.connectorId')) {
          return ['test-id', jest.fn()];
        }
        return [undefined, jest.fn()];
      });

      render(
        <TestProviders>
          <Router history={historyMock}>
            <UpsellingProvider upsellingService={mockUpselling}>
              <AttackDiscoveryPage />
            </UpsellingProvider>
          </Router>
        </TestProviders>
      );
    });

    it('invokes fetchAttackDiscoveries with the end, filter, size, and start parameters when the generate button is clicked,', () => {
      const generate = screen.getAllByTestId('generate');

      fireEvent.click(generate[0]);

      expect(fetchAttackDiscoveriesMock).toHaveBeenCalledWith({
        end: 'now',
        filter: undefined,
        overrideConnectorId: undefined,
        overrideEnd: undefined,
        overrideFilter: undefined,
        overrideSize: undefined,
        overrideStart: undefined,
        size: 100,
        start: 'now-24h',
      });
    });
  });

  describe('when loading', () => {
    beforeEach(() => {
      (useAttackDiscovery as jest.Mock).mockReturnValue(
        getMockUseAttackDiscoveriesWithNoAttackDiscoveriesLoading(jest.fn()) // <-- loading
      );

      render(
        <TestProviders>
          <Router history={historyMock}>
            <UpsellingProvider upsellingService={mockUpselling}>
              <AttackDiscoveryPage />
            </UpsellingProvider>
          </Router>
        </TestProviders>
      );
    });

    it('does NOT render the animated logo, because didInitialFetch is true', () => {
      expect(screen.queryByTestId('animatedLogo')).toBeNull();
    });

    it('does NOT render the summary', () => {
      expect(screen.queryByTestId('summary')).toBeNull();
    });

    it('renders the loading callout', () => {
      expect(screen.getByTestId('loadingCallout')).toBeInTheDocument();
    });

    it('does NOT render attack discoveries', () => {
      expect(screen.queryAllByTestId('attackDiscovery')).toHaveLength(0);
    });

    it('does NOT render the empty prompt', () => {
      expect(screen.queryByTestId('emptyPrompt')).toBeNull();
    });

    it('does NOT render the upgrade call to action', () => {
      expect(screen.queryByTestId('upgrade')).toBeNull();
    });
  });
});

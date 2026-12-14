/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { ObservabilityPublicStart } from '@kbn/observability-plugin/public';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { matchers } from '@emotion/jest';
import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useSearchParams } from '@kbn/shared-ux-router';
import type { ObservabilityOnboardingAppServices } from '../..';
import { IS_ADD_DATA_PAGE_V2_ENABLED } from '../../../common/feature_flags';
import { OBSERVABILITY_ONBOARDING_ADD_DATA_TILE_CLICK_TELEMETRY_EVENT } from '../../../common/telemetry_events';
import { createCallApi } from '../../services/rest/create_call_api';
import { ObservabilityOnboardingFlow } from '../observability_onboarding_flow';
import { LandingPage } from './landing';

expect.extend(matchers);

jest.mock('../onboarding_flow_form/onboarding_flow_form', () => ({
  OnboardingFlowForm: () => <div data-test-subj="onboardingFlowFormStub" />,
}));

jest.mock('./host', () => ({
  HostLinuxOtelPage: () => <div data-test-subj="hostLinuxOtelPageStub" />,
  HostLinuxAutoDetectPage: () => null,
  HostMacosOtelPage: () => null,
  HostMacosAutoDetectPage: () => null,
  HostWindowsOtelPage: () => null,
}));

jest.mock('./auto_detect', () => ({ AutoDetectPage: () => null }));
jest.mock('./otel_logs', () => ({ OtelLogsPage: () => null }));
jest.mock('./firehose', () => ({ FirehosePage: () => null }));
jest.mock('./otel_apm', () => ({ OtelApmPage: () => null }));
jest.mock('./cloudforwarder', () => ({ CloudForwarderPage: () => null }));

jest.mock('../shared/use_flow_breadcrumbs', () => ({
  useFlowBreadcrumb: jest.fn(),
}));

jest.mock('../shared/use_managed_otlp_service_availability', () => ({
  useManagedOtlpServiceAvailability: () => false,
}));

jest.mock('@elastic/eui-illustrations', () => {
  const stub = (id: string, title: string) => ({
    id,
    title,
    light: '<svg></svg>',
    dark: '<svg></svg>',
  });
  return {
    observabilityVideo: stub('observability-video', 'Observability video'),
    globalPeopleNetwork: stub('global-people-network', 'Global people network'),
    projectsGear: stub('projects-gear', 'Projects gear'),
    supportLaptop: stub('support-laptop', 'Support laptop'),
  };
});

const mockOpenCollectionCallbacks: Array<(groupId: string) => void> = [];

jest.mock('../add_data_page/observability_search_results', () => ({
  ObservabilitySearchResults: ({
    onOpenCollection,
  }: {
    onOpenCollection: (groupId: string) => void;
  }) => {
    mockOpenCollectionCallbacks.push(onOpenCollection);
    return (
      <div data-test-subj="observabilitySearchResultsStub">
        <button
          type="button"
          data-test-subj="stubOpenCollection"
          onClick={() => onOpenCollection('nginx')}
        >
          open chooser
        </button>
      </div>
    );
  },
}));

// Only Fleet's data hook and icon renderer are stubbed; the provider's module load
// and package query stay real code paths.
const mockUseAvailablePackages = jest.fn();
jest.mock('@kbn/fleet-plugin/public', () => {
  const actual = jest.requireActual('@kbn/fleet-plugin/public');
  const ReactActual = jest.requireActual('react');
  return {
    ...actual,
    AvailablePackagesHook: () =>
      Promise.resolve({ useAvailablePackages: mockUseAvailablePackages }),
    useGetSettingsQuery: () => ({ data: undefined }),
    CardIcon: () => ReactActual.createElement('span', { 'data-test-subj': 'variantRowIconStub' }),
  };
});

const member = (name: string, title: string) => ({
  id: `epr:${name}`,
  name,
  title,
  description: 'Member.',
  categories: ['observability'],
  icons: [],
  url: `/app/integrations/detail/${name}`,
  version: '1.0.0',
  integration: '',
  type: 'integration',
});

const collectionCard = (groupId: string, title: string, members: string[]) => ({
  id: `collection:${groupId}`,
  name: groupId,
  title,
  description: 'Choose a collection method.',
  categories: ['observability'],
  icons: [],
  url: `/app/integrations/collection/${groupId}`,
  version: '',
  integration: '',
  isCollectionCard: true,
  groupMembers: members.map((name) => member(name, name)),
});

// Docker is a curated tile, so it covers a chooser opened outside the results.
const collectionCards = [
  collectionCard('nginx', 'Nginx', ['nginx', 'nginx_otel']),
  collectionCard('docker', 'Docker', ['docker', 'docker_otel']),
];

const memberHrefs = () =>
  screen
    .getAllByTestId(/^collectionVariantRow-/)
    .map((row) => row.querySelector('a')?.getAttribute('href') ?? '');

beforeEach(() => {
  mockOpenCollectionCallbacks.length = 0;
  mockUseAvailablePackages.mockClear();
  mockUseAvailablePackages.mockReturnValue({
    isLoading: false,
    eprPackageLoadingError: undefined,
    allCards: collectionCards,
  });
});

// Collection-aware tiles start as ordinary links and lose the href once Fleet's
// packages land, so tests that click one wait for the swap.
const waitForCollectionTile = (tileId: string) =>
  waitFor(() => expect(screen.getByTestId(tileId)).not.toHaveAttribute('href'));

const LocationDisplay = () => {
  const location = useLocation();
  return <div data-test-subj="locationPathname">{location.pathname}</div>;
};

const LocationSearchDisplay = () => {
  const location = useLocation();
  return <div data-test-subj="locationSearch">{location.search}</div>;
};

// Stands in for the back button or a deep link: something other than the flyout's
// own close button taking the group id out of the url.
const CollectionParamControls = () => {
  const [params, setParams] = useSearchParams();
  const dropCollection = () => {
    const next = new URLSearchParams(params);
    next.delete('collection');
    setParams(next);
  };
  return (
    <button type="button" data-test-subj="stubDropCollectionParam" onClick={dropCollection}>
      drop collection
    </button>
  );
};

// Models Fleet's react-query data arriving late: only its own hook consumer
// re-renders, so a page-level re-render cannot fake the update.
const createPackagesFeed = (initialCards: unknown[]) => {
  let cards = initialCards;
  const listeners = new Set<() => void>();

  const usePackages = () => {
    const [, bump] = React.useState(0);
    React.useEffect(() => {
      const listener = () => bump((count) => count + 1);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }, []);
    return { isLoading: false, eprPackageLoadingError: undefined, allCards: cards };
  };

  const publish = (nextCards: unknown[]) => {
    cards = nextCards;
    act(() => {
      listeners.forEach((listener) => listener());
    });
  };

  return { usePackages, publish };
};

// Stock and serverless config omit the grouping flag; Fleet still groups by
// default. Tests use that empty config so a gate that required the flag to be
// named would fail here the same way production does.
const fleetService = {
  config: {},
  authz: { fleet: { readSettings: true } },
} as unknown as NonNullable<ObservabilityOnboardingAppServices['fleet']>;

const createObservabilityServices = (
  coreStart: ReturnType<typeof coreMock.createStart>
): ObservabilityOnboardingAppServices => ({
  ...coreStart,
  fleet: fleetService,
  share: sharePluginMock.createStartContract(),
  context: {
    isDev: false,
    isCloud: false,
    isServerless: false,
    stackVersion: '9.0.0',
  },
  config: {
    ui: { enabled: true },
    serverless: { enabled: false },
  },
  observability: {
    config: {
      unsafe: {
        alertDetails: {
          uptime: { enabled: false },
        },
      },
      managedOtlpServiceUrl: '',
    },
    observabilityRuleTypeRegistry: {
      register: jest.fn(),
      getFormatter: jest.fn(() => undefined),
      list: jest.fn(() => []),
    },
    useRulesLink: jest.fn(() => ({ href: '/' })),
  } as ObservabilityPublicStart,
});

const renderWithFlag = (enabled: boolean | undefined, initialPath: string = '/') => {
  const coreStart = coreMock.createStart();
  coreStart.featureFlags.useBooleanValue.mockImplementation((id, fallback) =>
    id === IS_ADD_DATA_PAGE_V2_ENABLED ? enabled ?? fallback : fallback
  );
  createCallApi(coreStart);
  const services = createObservabilityServices(coreStart);
  return render(
    <I18nProvider>
      <KibanaContextProvider services={services}>
        <MemoryRouter initialEntries={[initialPath]}>
          <LandingPage />
        </MemoryRouter>
      </KibanaContextProvider>
    </I18nProvider>
  );
};

const renderLandingWithRouter = (enabled: boolean) => {
  const coreStart = coreMock.createStart();
  coreStart.featureFlags.useBooleanValue.mockImplementation((id, fallback) =>
    id === IS_ADD_DATA_PAGE_V2_ENABLED ? enabled : fallback
  );
  createCallApi(coreStart);
  const services = createObservabilityServices(coreStart);
  return render(
    <I18nProvider>
      <KibanaContextProvider services={services}>
        <MemoryRouter initialEntries={['/']}>
          <LandingPage />
          <LocationDisplay />
        </MemoryRouter>
      </KibanaContextProvider>
    </I18nProvider>
  );
};

const renderLandingAtPath = (initialPath: string) => {
  const coreStart = coreMock.createStart();
  coreStart.featureFlags.useBooleanValue.mockImplementation((id, fallback) =>
    id === IS_ADD_DATA_PAGE_V2_ENABLED ? true : fallback
  );
  createCallApi(coreStart);
  const services = createObservabilityServices(coreStart);
  render(
    <I18nProvider>
      <KibanaContextProvider services={services}>
        <MemoryRouter initialEntries={[initialPath]}>
          <LandingPage />
          <LocationSearchDisplay />
          <CollectionParamControls />
        </MemoryRouter>
      </KibanaContextProvider>
    </I18nProvider>
  );
  return coreStart;
};

const renderFlowAtPath = (enabled: boolean, path: string) => {
  const coreStart = coreMock.createStart();
  coreStart.featureFlags.useBooleanValue.mockImplementation((id, fallback) =>
    id === IS_ADD_DATA_PAGE_V2_ENABLED ? enabled : fallback
  );
  createCallApi(coreStart);
  const services = createObservabilityServices(coreStart);
  return render(
    <I18nProvider>
      <KibanaContextProvider services={services}>
        <MemoryRouter initialEntries={[path]}>
          <ObservabilityOnboardingFlow />
        </MemoryRouter>
      </KibanaContextProvider>
    </I18nProvider>
  );
};

beforeAll(() => {
  window.scrollTo = jest.fn();
});

describe('LandingPage', () => {
  it('renders the V2 layout when the flag is on', () => {
    expect(renderWithFlag(true).queryByTestId('addDataPageV2')).toBeInTheDocument();
  });

  it('renders the V2 layout when no flag value is served', () => {
    expect(renderWithFlag(undefined).queryByTestId('addDataPageV2')).toBeInTheDocument();
  });

  it('does not render the V2 layout when the flag is off', () => {
    expect(renderWithFlag(false).queryByTestId('addDataPageV2')).not.toBeInTheDocument();
  });

  it('opens on the All integrations tab, without the endpoints widget', () => {
    const view = renderWithFlag(true);
    expect(view.getByRole('tab', { name: 'All integrations' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(view.getByRole('tab', { name: 'Endpoints' })).toHaveAttribute('aria-selected', 'false');
    expect(
      view.queryByTestId('observabilityOnboardingApiEndpointTab-elasticsearch')
    ).not.toBeInTheDocument();
  });

  it('links the Endpoints tab to its own url', () => {
    const view = renderWithFlag(true);
    expect(view.getByTestId('observabilityOnboardingAddDataTab-endpoints')).toHaveAttribute(
      'href',
      '/endpoints'
    );
  });

  it('renders the endpoints widget on the Endpoints tab', () => {
    const view = renderFlowAtPath(true, '/endpoints');
    expect(view.getByRole('tab', { name: 'Endpoints' })).toHaveAttribute('aria-selected', 'true');
    expect(
      view.queryByTestId('observabilityOnboardingApiEndpointTab-elasticsearch')
    ).toBeInTheDocument();
    expect(
      view.getByRole('heading', { level: 2, name: 'Connect directly to the endpoint' })
    ).toBeInTheDocument();
    expect(view.queryByTestId('addDataDocsLinks')).not.toBeInTheDocument();
  });

  it('shows the V1 page at /endpoints when V2 is off', () => {
    const view = renderFlowAtPath(false, '/endpoints');
    expect(view.queryByTestId('onboardingFlowFormStub')).toBeInTheDocument();
  });

  it('renders the documentation and support section in the V2 layout', () => {
    expect(renderWithFlag(true).queryByTestId('addDataDocsLinks')).toBeInTheDocument();
  });
});

describe('LandingPage host tiles (V2)', () => {
  it.each([
    ['linux', '/host/linux'],
    ['macos', '/host/macos'],
    ['windows', '/host/windows'],
  ] as const)('navigates to %s sub-page when its tile is clicked', async (tileId, expectedPath) => {
    const user = userEvent.setup();
    const { getByTestId } = renderLandingWithRouter(true);
    const tile = getByTestId(`observabilityOnboardingIntegrationTile-${tileId}`);
    await user.click(tile);
    expect(getByTestId('locationPathname')).toHaveTextContent(expectedPath);
  });
});

describe('LandingPage Kubernetes tile (V2)', () => {
  it('navigates to the Kubernetes page when its tile is clicked', async () => {
    const user = userEvent.setup();
    const { getByTestId } = renderLandingWithRouter(true);
    const tile = getByTestId('observabilityOnboardingIntegrationTile-kubernetes');
    await user.click(tile);
    expect(getByTestId('locationPathname')).toHaveTextContent('/kubernetes');
  });
});

describe('LandingPage host tile routes (V2 gated)', () => {
  it('renders the V1 landing page when the flag is off and the path is /host/linux', () => {
    renderFlowAtPath(false, '/host/linux');
    expect(screen.getByTestId('onboardingFlowFormStub')).toBeInTheDocument();
    expect(screen.queryByTestId('hostLinuxOtelPageStub')).toBeNull();
    expect(screen.queryByTestId('addDataPageV2')).toBeNull();
  });
});

describe('LandingPage search (V2, Variant A)', () => {
  it('keeps the curated grid visible while a search term is active', () => {
    renderWithFlag(true, '/?search=docker');
    expect(screen.getByTestId('observabilitySearchResultsStub')).toBeInTheDocument();
    expect(
      screen.getByTestId('observabilityOnboardingIntegrationTile-kubernetes')
    ).toBeInTheDocument();
  });

  it('does not render the results block without a search term', () => {
    renderWithFlag(true);
    expect(screen.queryByTestId('observabilitySearchResultsStub')).not.toBeInTheDocument();
    expect(
      screen.getByTestId('observabilityOnboardingIntegrationTile-kubernetes')
    ).toBeInTheDocument();
  });

  it('places the search bar before the All integrations section', () => {
    renderWithFlag(true);
    const searchBar = screen.getByTestId('observabilityOnboardingIntegrationsSearchFieldSearch');
    const heading = screen.getByRole('heading', { name: 'All integrations' });
    expect(searchBar.compareDocumentPosition(heading)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});

describe('LandingPage package loading (V2)', () => {
  it('asks Fleet for packages on arrival', async () => {
    renderWithFlag(true);

    await waitFor(() => expect(mockUseAvailablePackages).toHaveBeenCalled());
  });

  it('shows the docker variants badge on arrival', async () => {
    renderWithFlag(true);

    await waitFor(() =>
      expect(screen.getByTestId('observabilityOnboardingIntegrationTile-docker')).toHaveTextContent(
        '2 variants'
      )
    );
  });
});

describe('LandingPage collection chooser (V2)', () => {
  // The path a refresh and a return from a member's detail page both take.
  it('opens the chooser named in the url once packages load', async () => {
    renderLandingAtPath('/?search=nginx&collection=nginx');

    expect(await screen.findByTestId('collectionFlyout')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Nginx' })).toBeInTheDocument();
  });

  it('opens the chooser named in the url without a search', async () => {
    renderLandingAtPath('/?collection=docker');

    expect(await screen.findByTestId('collectionFlyout')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Docker' })).toBeInTheDocument();
  });

  // The url names the open chooser, so a refresh or a shared link restores it.
  it('writes the collection param when the chooser opens', async () => {
    const user = userEvent.setup();
    renderLandingAtPath('/?search=nginx');

    await user.click(screen.getByTestId('stubOpenCollection'));
    expect(await screen.findByTestId('collectionFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('locationSearch')).toHaveTextContent('collection=nginx');
  });

  // Without the strip, a refresh after closing would resurrect the chooser.
  it('drops the collection param when the chooser closes, keeping the search', async () => {
    const user = userEvent.setup();
    renderLandingAtPath('/?search=nginx&collection=nginx');
    await screen.findByTestId('collectionFlyout');

    await user.click(screen.getByTestId('euiFlyoutCloseButton'));
    expect(screen.queryByTestId('collectionFlyout')).not.toBeInTheDocument();
    expect(screen.getByTestId('locationSearch')).toHaveTextContent('?search=nginx');
    expect(screen.getByTestId('locationSearch')).not.toHaveTextContent('collection');
  });

  // Covers the back button, a deep link, and the search term changing.
  it('closes the chooser when the collection param leaves the url', async () => {
    const user = userEvent.setup();
    renderLandingAtPath('/?search=nginx&collection=nginx');
    await screen.findByTestId('collectionFlyout');

    await user.click(screen.getByTestId('stubDropCollectionParam'));
    expect(screen.queryByTestId('collectionFlyout')).not.toBeInTheDocument();
  });

  it('follows refreshed package data while the chooser is open', async () => {
    const feed = createPackagesFeed(collectionCards);
    mockUseAvailablePackages.mockImplementation(feed.usePackages);
    renderLandingAtPath('/?search=nginx&collection=nginx');
    await screen.findByTestId('collectionFlyout');
    expect(screen.getAllByTestId(/^collectionVariantRow-/)).toHaveLength(2);

    feed.publish([
      collectionCard('nginx', 'Nginx', ['nginx', 'nginx_otel', 'nginx_otel_hostmetrics']),
    ]);

    await waitFor(() => expect(screen.getAllByTestId(/^collectionVariantRow-/)).toHaveLength(3));
  });

  // Every curated tile is rebuilt whenever this callback changes identity, so it
  // has to outlive the url updates that typing produces.
  it('keeps the open-chooser callback stable while the search term changes', async () => {
    const user = userEvent.setup();
    renderLandingAtPath('/?search=nginx');
    await screen.findByTestId('observabilitySearchResultsStub');
    const [firstCallback] = mockOpenCollectionCallbacks;

    await user.type(
      screen.getByTestId('observabilityOnboardingIntegrationsSearchFieldSearch'),
      'x'
    );

    await waitFor(() =>
      expect(screen.getByTestId('locationSearch')).toHaveTextContent('search=nginxx')
    );
    expect(mockOpenCollectionCallbacks.at(-1)).toBe(firstCallback);
  });

  // The grid stays visible during a search, so a tile can be clicked with one running.
  it('keeps the active search in member links of a chooser opened from a curated tile', async () => {
    const user = userEvent.setup();
    renderLandingAtPath('/?search=docker');
    await waitForCollectionTile('observabilityOnboardingIntegrationTile-docker');

    await user.click(screen.getByTestId('observabilityOnboardingIntegrationTile-docker'));
    await screen.findByTestId('collectionFlyout');

    expect(screen.getByTestId('locationSearch')).toHaveTextContent('search=docker');
    for (const href of memberHrefs()) {
      expect(href).toContain(
        `returnPath=${encodeURIComponent('?search=docker&collection=docker')}`
      );
    }
  });
});

describe('LandingPage tile click telemetry (V2)', () => {
  const reportedTileClicks = (coreStart: ReturnType<typeof coreMock.createStart>) =>
    coreStart.analytics.reportEvent.mock.calls
      .filter(
        ([eventType]) =>
          eventType === OBSERVABILITY_ONBOARDING_ADD_DATA_TILE_CLICK_TELEMETRY_EVENT.eventType
      )
      .map(([, fields]) => fields);

  it('reports opening a collection and picking a variant as exactly two events, in order', async () => {
    const user = userEvent.setup();
    const coreStart = renderLandingAtPath('/');
    await waitForCollectionTile('observabilityOnboardingIntegrationTile-docker');

    await user.click(screen.getByTestId('observabilityOnboardingIntegrationTile-docker'));
    await screen.findByTestId('collectionFlyout');
    await user.click(screen.getByTestId('collectionVariantRow-epr:docker_otel'));

    expect(reportedTileClicks(coreStart)).toEqual([
      { tile_id: 'docker', surface: 'tile', collection_id: 'docker', has_search_term: false },
      {
        tile_id: 'epr:docker_otel',
        surface: 'collection_variant',
        collection_id: 'docker',
        is_recommended: false,
        has_search_term: false,
      },
    ]);
  });

  it('flags a tile clicked after a search was typed', async () => {
    const user = userEvent.setup();
    const coreStart = renderLandingAtPath('/');

    await user.type(
      screen.getByTestId('observabilityOnboardingIntegrationsSearchFieldSearch'),
      'k8s'
    );
    await waitFor(() =>
      expect(screen.getByTestId('locationSearch')).toHaveTextContent('search=k8s')
    );
    await user.click(screen.getByTestId('observabilityOnboardingIntegrationTile-kubernetes'));

    expect(reportedTileClicks(coreStart)).toEqual([
      { tile_id: 'kubernetes', surface: 'tile', has_search_term: true },
    ]);
  });
});

describe('LandingPage integrations section header spacing (V2)', () => {
  it('matches the design spec 12px gap between the title and subtitle', () => {
    renderWithFlag(true);
    const heading = screen.getByRole('heading', { level: 2, name: 'All integrations' });
    const spacer = heading.nextElementSibling;
    expect(spacer).toHaveStyleRule('block-size', '12px');
  });
});

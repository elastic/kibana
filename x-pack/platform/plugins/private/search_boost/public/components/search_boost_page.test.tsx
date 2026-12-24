/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LABELED_PROFILE_NAME } from '../../common/profiles';
import React from 'react';
import { createMemoryHistory } from 'history';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { EuiFlyoutProps } from '@elastic/eui';
import { APP_HEADER_TEST_SUBJECTS, APP_MENU_TEST_SUBJECTS } from '@kbn/app-header';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { contentListQueryClient } from '@kbn/content-list-provider';
import { coreMock, httpServiceMock } from '@kbn/core/public/mocks';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { Router } from '@kbn/shared-ux-router';
import {
  BOOST_LIMITS_API_PATH,
  PROFILES_API_PATH,
  RULES_API_PATH,
  SIMULATE_API_PATH,
  TARGETS_API_PATH,
} from '../../common/constants';
import {
  getDefaultRuleProfileApiPath,
  getProfileDeletedRulesApiPath,
  getRuleFallbacksApiPath,
} from '../../common/api_paths';
import type {
  BoostProfile,
  BoostRuleInput,
  GetBoostLimitsResponse,
  GetBoostTargetsResponse,
  GetProfileDeletedRulesResponse,
  GetRuleFallbacksResponse,
  SimulateBoostResponse,
} from '../../common/types';
import type { DatastreamFlyoutProps } from '@kbn/index-management-shared-types';
import { isDefaultRule } from '../../common/rules';
import type { BoostRuleListItem } from '../../common/types';
import { SearchBoostServicesProvider } from '../services_context';
import type { IndexManagementServices } from '../types';
import { showErrorToast } from './error_details/show_error_toast';
import { createFetchError } from './test_utils/create_fetch_error';
import { mockProfiles, mockRules } from './test_utils/mock_boost_data';
import { SearchBoostPage } from './search_boost_page';

jest.mock('./error_details/show_error_toast', () => ({ showErrorToast: jest.fn() }));

// EUI's test build of `EuiFlyout` leaves out the flyout menu, so it's rendered here.
jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual<typeof import('@elastic/eui')>('@elastic/eui');
  return {
    ...actual,
    EuiFlyout: ({ flyoutMenuProps, children, ...props }: EuiFlyoutProps) => (
      <actual.EuiFlyout {...props}>
        {flyoutMenuProps ? <actual.EuiFlyoutMenu {...flyoutMenuProps} hideCloseButton /> : null}
        {children}
      </actual.EuiFlyout>
    ),
  };
});

jest.mock('../../common/profile_fields', () => ({
  ...jest.requireActual('../../common/profile_fields'),
  PROFILE_FIELD_FLAGS: { oneExtraCopy: false, prewarm: true, pinned: true },
}));

const showErrorToastMock = jest.mocked(showErrorToast);

const CATALOG_FALLBACKS: GetRuleFallbacksResponse = {
  fallbacks: [
    {
      name: 'catalog-products',
      nextRuleName: 'default_indices',
      nextProfileName: LABELED_PROFILE_NAME.defaultIndices,
    },
  ],
};

const CATALOG_FAST_DELETED_RULES: GetProfileDeletedRulesResponse = {
  rules: [{ name: 'catalog', fallbacks: CATALOG_FALLBACKS.fallbacks }],
};

const PERIOD_SIZES = { recent: 2_147_483_648, standard: 524_288_000, background: 0 };

const TARGETS: GetBoostTargetsResponse = {
  targets: {
    indices: [{ name: 'catalog-products' }, { name: 'catalog-archive-2025' }],
    data_streams: [{ name: 'logs-nginx-default' }],
  },
};

const LIMITS: GetBoostLimitsResponse = {
  limits: {
    indices: { minBoost: 1, maxBoost: 20 },
    data_streams: { minBoost: 1, maxBoost: 1 },
  },
};

/** A data streams profile inside the limits above, whatever they are. */
const { minBoost: DATA_STREAMS_MIN, maxBoost: DATA_STREAMS_MAX } = LIMITS.limits.data_streams;
const VALID_DATA_STREAMS_PROFILES = mockProfiles.map((profile) =>
  profile.name === 'logs-recent-week' && profile.type === 'data_streams'
    ? {
        ...profile,
        recent: { ...profile.recent, min_boost: DATA_STREAMS_MIN, max_boost: DATA_STREAMS_MAX },
        standard: { ...profile.standard, min_boost: DATA_STREAMS_MIN, max_boost: DATA_STREAMS_MAX },
        background: { min_boost: DATA_STREAMS_MIN, max_boost: DATA_STREAMS_MAX },
      }
    : profile
);

const fetchError = (body: object) => Object.assign(new Error('Request failed'), { body });

const readBody = (options: unknown): string =>
  typeof options === 'object' &&
  options !== null &&
  'body' in options &&
  typeof options.body === 'string'
    ? options.body
    : '';

interface CreateHttpOptions {
  rules?: BoostRuleListItem[];
  profiles?: readonly BoostProfile[];
  /** Fails every request to this path. */
  failingPath?: string;
}

const createHttp = ({
  rules = mockRules,
  profiles: initialProfiles = mockProfiles,
  failingPath,
}: CreateHttpOptions = {}) => {
  const http = httpServiceMock.createStartContract();
  // Profiles created and default rules changed in a test are listed when the lists load again,
  // as Elasticsearch would.
  const profiles: BoostProfile[] = [...initialProfiles];
  let currentRules = rules;
  http.get.mockImplementation(async (path: unknown) => {
    if (path === failingPath) {
      throw fetchError({ statusCode: 500, message: 'Something broke' });
    }
    switch (path) {
      case PROFILES_API_PATH:
        return { profiles: [...profiles] };
      case TARGETS_API_PATH:
        return TARGETS;
      case BOOST_LIMITS_API_PATH:
        return LIMITS;
      case getRuleFallbacksApiPath('catalog'):
        return CATALOG_FALLBACKS;
      case getProfileDeletedRulesApiPath('catalog-fast'):
        return CATALOG_FAST_DELETED_RULES;
      default:
        return { rules: currentRules };
    }
  });
  http.put.mockImplementation(async (path: unknown, options?: unknown) => {
    const changed = currentRules.find(({ name }) => path === getDefaultRuleProfileApiPath(name));
    if (changed) {
      const { boost_profile: profileName } = JSON.parse(readBody(options));
      currentRules = currentRules.map((rule) =>
        rule === changed ? { ...rule, boost_profile: profileName } : rule
      );
    }
    return {};
  });
  http.post.mockImplementation(async (path: unknown, options?: unknown) => {
    if (path === SIMULATE_API_PATH) {
      return {
        periodSizes: PERIOD_SIZES,
        storageSizes: { 'catalog-products': 1_200_000_000, 'catalog-reviews': 340_000_000 },
        outrankedByRuleNames: {},
      };
    }
    if (path === PROFILES_API_PATH) {
      profiles.push({ ...JSON.parse(readBody(options)), is_builtin: false });
    }
    return {};
  });
  return http;
};

const getRuleListRequests = (http: ReturnType<typeof createHttp>) =>
  http.get.mock.calls.filter(([path]: unknown[]) => path === RULES_API_PATH);

// Failed queries are expected here, so react-query doesn't need to log them.
const createQueryClient = () =>
  new QueryClient({ logger: { log: () => {}, warn: () => {}, error: () => {} } });

const DataStreamFlyout = ({ datastreamName, onClose }: DatastreamFlyoutProps) => (
  <div data-test-subj="dataStreamFlyout">
    {datastreamName}
    <button onClick={() => onClose()}>Close</button>
    <button onClick={() => onClose(true)}>Delete</button>
  </div>
);

const createIndexManagement = () => {
  const locator = {
    getRedirectUrl: jest.fn(
      (params: Record<string, string>) => `/app/management?${new URLSearchParams(params)}`
    ),
    navigateSync: jest.fn(),
  };
  const services: IndexManagementServices = {
    locator: locator as unknown as IndexManagementServices['locator'],
    DataStreamFlyout,
  };
  return { services, locator };
};

interface RenderPageOptions {
  http?: ReturnType<typeof createHttp>;
  initialPath?: string;
  canEdit?: boolean;
  canOpenIndexManagement?: boolean;
}

const renderPage = ({
  http = createHttp(),
  initialPath = '/',
  canEdit = false,
  canOpenIndexManagement = true,
}: RenderPageOptions = {}) => {
  const history = createMemoryHistory({ initialEntries: [initialPath] });
  const services = { ...coreMock.createStart(), http };
  const indexManagement = createIndexManagement();
  const { unmount } = render(
    <MockAppHeaderProvider>
      <I18nProvider>
        <SearchBoostServicesProvider services={services}>
          <QueryClientProvider client={createQueryClient()}>
            <Router history={history}>
              <SearchBoostPage
                canEdit={canEdit}
                indexManagement={canOpenIndexManagement ? indexManagement.services : undefined}
              />
            </Router>
          </QueryClientProvider>
        </SearchBoostServicesProvider>
      </I18nProvider>
    </MockAppHeaderProvider>
  );
  return { http, services, history, unmount, locator: indexManagement.locator };
};

const getRow = async (name: string) =>
  within((await screen.findByRole('link', { name })).closest('tr')!);

/** Clicks a row action, opening the row's "All actions" menu when the action is in it. */
const clickRowAction = async (name: string, testId: string) => {
  const row = await getRow(name);
  const inlineAction = row.queryByTestId(testId);
  if (!inlineAction) {
    await userEvent.click(row.getByRole('button', { name: /^All actions/ }));
  }
  // Other rows show the same action, so it's looked up in the menu that opened.
  await userEvent.click(
    inlineAction ?? within(await screen.findByRole('dialog')).getByTestId(testId)
  );
};

/** Rejects saving to `path` as taken, while other posts, such as simulations, still succeed. */
const createNameInUseError = () =>
  createFetchError({
    response: new Response(null, { status: 409 }),
    body: { message: 'taken', attributes: { code: 'name_in_use' } },
  });

const rejectNameInUse = (http: ReturnType<typeof createHttp>, path: string) =>
  http.post.mockImplementation(async (calledPath: unknown) => {
    if (calledPath === path) {
      throw createNameInUseError();
    }
    return { storageSizes: {}, outrankedByRuleNames: {} };
  });

/** Opens the overflow menu of a details page's header, returning the action in it. */
const openHeaderAction = async (testId: string) => {
  await userEvent.click(await screen.findByTestId(APP_MENU_TEST_SUBJECTS.overflowButton));
  return screen.findByTestId(testId);
};

const getFlyoutButton = (name: 'Close' | 'Delete') =>
  within(screen.getByTestId('dataStreamFlyout')).getByRole('button', { name });

describe('SearchBoostPage', () => {
  afterEach(() => {
    contentListQueryClient.clear();
  });

  it('shows the title and description', () => {
    renderPage();

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('Search boost');
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.description)).toHaveTextContent(
      'Project-wide defaults determine the search resources allocated to your indices and data streams. Create boost rules to override those defaults with a different boost profile for specific indices or data streams.'
    );
  });

  it('opens the boost rules tab by default once profiles and rules load', async () => {
    const { http, history } = renderPage();

    expect(screen.getByTestId('searchBoostLoading')).toBeInTheDocument();
    expect(await screen.findByTestId('searchBoostRulesTable')).toBeInTheDocument();
    expect(history.location.pathname).toBe('/rules');
    expect(screen.getByTestId('searchBoostTab-rules')).toHaveAttribute('aria-selected', 'true');
    expect(http.get).toHaveBeenCalledWith(PROFILES_API_PATH, { signal: expect.any(AbortSignal) });
    expect(http.get).toHaveBeenCalledWith(RULES_API_PATH, { signal: expect.any(AbortSignal) });
  });

  it('cancels the requests when leaving the page', async () => {
    const signals: Array<AbortSignal | null | undefined> = [];
    const http = createHttp();
    http.get.mockImplementation((_path: unknown, options?: { signal?: AbortSignal | null }) => {
      signals.push(options?.signal);
      return new Promise(() => {});
    });
    const { unmount } = renderPage({ http });
    await waitFor(() => expect(signals).toHaveLength(2));

    unmount();

    expect(signals.map((signal) => signal?.aborted)).toEqual([true, true]);
  });

  it('shows the project defaults', async () => {
    renderPage();

    const section = await screen.findByTestId('searchBoostProjectDefaults');
    expect(within(section).getByTestId('searchBoostProjectDefaultValue-indices')).toHaveTextContent(
      'Performant'
    );
    expect(within(section).getByTestId('searchBoostProjectDefaultCount-indices')).toHaveTextContent(
      '4 indices'
    );
    expect(
      within(section).getByTestId('searchBoostProjectDefaultValue-data_streams')
    ).toHaveTextContent('Last 7 days');
    expect(
      within(section).getByTestId('searchBoostProjectDefaultCount-data_streams')
    ).toHaveTextContent('1 data stream');
    expect(
      within(section).queryByTestId(/^searchBoostEditProjectDefault-/)
    ).not.toBeInTheDocument();
  });

  it('shows Edit on the project defaults to editors', async () => {
    renderPage({ canEdit: true });

    const section = await screen.findByTestId('searchBoostProjectDefaults');
    expect(within(section).getAllByTestId(/^searchBoostEditProjectDefault-/)).toHaveLength(2);
  });

  it('shows empty cards when Elasticsearch returns no default rules', async () => {
    renderPage({
      http: createHttp({ rules: mockRules.filter((rule) => !isDefaultRule(rule)) }),
    });

    const section = await screen.findByTestId('searchBoostProjectDefaults');
    for (const type of ['indices', 'data_streams']) {
      expect(
        within(section).getByTestId(`searchBoostProjectDefaultEmpty-${type}`)
      ).toHaveTextContent('No default boost profile found.');
    }
    expect(
      within(section).queryByTestId(/^searchBoostProjectDefault-(indices|data_streams)$/)
    ).not.toBeInTheDocument();
  });

  it("opens a project default's custom profile", async () => {
    const rules = mockRules.map((rule) =>
      rule.name === 'default_indices' ? { ...rule, boost_profile: 'catalog-fast' } : rule
    );
    const { history } = renderPage({ http: createHttp({ rules }) });

    await userEvent.click(
      await screen.findByTestId('searchBoostProjectDefaultProfileLink-indices')
    );
    expect(history.location.pathname).toBe('/profiles/catalog-fast');
    expect(await screen.findByTestId('searchBoostProfileSettings')).toBeInTheDocument();
  });

  it('opens the details page of a profile from its name', async () => {
    const { history } = renderPage({ initialPath: '/profiles' });

    await userEvent.click(await screen.findByRole('link', { name: 'catalog-fast' }));
    expect(history.location.pathname).toBe('/profiles/catalog-fast');
    expect(await screen.findByTestId('searchBoostProfileSettings')).toBeInTheDocument();
  });

  it('opens the details page of a rule from its name', async () => {
    const { history } = renderPage({ initialPath: '/rules' });

    await userEvent.click(await screen.findByRole('link', { name: 'catalog' }));
    expect(history.location.pathname).toBe('/rules/catalog');
    expect(await screen.findByTestId('searchBoostRuleSettings')).toBeInTheDocument();
  });

  it('shows the rule name, badges and back link on a rule details page', async () => {
    renderPage({ initialPath: '/rules/default_indices' });

    expect(await screen.findByTestId('searchBoostRuleSettings')).toBeInTheDocument();
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent('default_indices');
    expect(screen.getByText('Indices')).toBeInTheDocument();
    expect(screen.getByText('Default')).toBeInTheDocument();
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.back).closest('a')).toHaveAttribute(
      'href',
      '/rules'
    );
  });

  it("opens the rule's profile, and the rules list filtered by a profile", async () => {
    const { history } = renderPage({ initialPath: '/rules/catalog' });

    await userEvent.click(await screen.findByRole('link', { name: 'catalog-fast' }));
    expect(history.location.pathname).toBe('/profiles/catalog-fast');

    await userEvent.click(within(screen.getByTestId('searchBoostProfileUsage')).getByRole('link'));
    expect(history.location.pathname).toBe('/rules');
    expect(history.location.search).toBe('?profile=catalog-fast');
  });

  it('simulates the rule to show the data in each period on its details page', async () => {
    const http = createHttp();
    renderPage({ http, initialPath: '/rules/web-logs' });

    await waitFor(() =>
      expect(screen.getByTestId('searchBoostTimeline-period-recent-size')).toHaveTextContent('2 GB')
    );
    expect(http.post).toHaveBeenCalledWith(SIMULATE_API_PATH, {
      body: JSON.stringify({
        rule: {
          name: 'web-logs',
          index_pattern: 'logs-*',
          boost_profile: 'logs-recent-week',
          priority: 5,
        },
      }),
      signal: expect.any(AbortSignal),
    });
  });

  it('simulates the profile to show the data in each period on its details page', async () => {
    const http = createHttp();
    renderPage({ http, initialPath: '/profiles/logs-recent-week' });

    await waitFor(() =>
      expect(screen.getByTestId('searchBoostTimeline-period-recent-size')).toHaveTextContent('2 GB')
    );
    expect(http.post).toHaveBeenCalledWith(SIMULATE_API_PATH, {
      body: JSON.stringify({
        profile: mockProfiles.find(({ name }) => name === 'logs-recent-week'),
      }),
      signal: expect.any(AbortSignal),
    });
  });

  it('keeps the timeline when the data in each period cannot be loaded', async () => {
    const http = createHttp();
    http.post.mockRejectedValue(new Error('Forbidden'));
    renderPage({ http, initialPath: '/rules/web-logs' });

    expect(await screen.findByTestId('searchBoostTimeline')).toBeInTheDocument();
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(screen.getByTestId('searchBoostTimeline-period-recent-size')).toHaveTextContent('—');
  });

  it('takes the storage size of each match from the simulation, not from the list', async () => {
    const http = createHttp();
    http.post.mockResolvedValue({
      storageSizes: { 'catalog-products': 1_048_576, 'catalog-reviews': 2_097_152 },
      outrankedByRuleNames: {},
    });
    renderPage({ http, initialPath: '/rules/catalog' });

    await waitFor(() =>
      expect(screen.getByTestId('searchBoostSetting-storageSize')).toHaveTextContent('3 MB')
    );
    expect(http.post).toHaveBeenCalledWith(SIMULATE_API_PATH, {
      body: JSON.stringify({
        rule: {
          name: 'catalog',
          index_pattern: 'catalog-*',
          boost_profile: 'catalog-fast',
          priority: 10,
        },
      }),
      signal: expect.any(AbortSignal),
    });
  });

  it('shows no storage size while the simulation loads', async () => {
    const http = createHttp();
    http.post.mockReturnValue(new Promise(() => {}));
    renderPage({ http, initialPath: '/rules/catalog' });

    expect(await screen.findByTestId('searchBoostSetting-storageSize')).toHaveTextContent('—');
  });

  it('opens a rule from the rules using a profile', async () => {
    const { history } = renderPage({ initialPath: '/profiles/logs-recent-week' });

    const rules = await screen.findByTestId('searchBoostProfileRulesTable');
    await userEvent.click(within(rules).getByRole('link', { name: 'web-logs' }));

    expect(history.location.pathname).toBe('/rules/web-logs');
  });

  // Elasticsearch accepts `%`, `@`, `+` and `~` in rule names.
  it.each(['logs@custom+v1', 'logs%40custom', '100%25', 'logs~25'])(
    'opens a rule named %s, also after a reload',
    async (name) => {
      const http = createHttp({ rules: [{ ...mockRules[2], name }] });
      const { history, unmount } = renderPage({ http, initialPath: '/rules' });

      await userEvent.click(await screen.findByRole('link', { name }));
      expect(await screen.findByTestId('searchBoostRuleSettings')).toBeInTheDocument();
      expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent(name);

      // A reload parses the address bar, which holds the path as `history` decoded it.
      const addressBar = history.createHref(history.location);
      unmount();
      contentListQueryClient.clear();
      renderPage({ http, initialPath: addressBar });
      expect(await screen.findByTestId('searchBoostRuleSettings')).toBeInTheDocument();
      expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent(name);
    }
  );

  it.each([
    ['/rules/missing', 'Boost rule not found', '/rules'],
    ['/profiles/missing', 'Boost profile not found', '/profiles'],
  ])('shows %s as not found, with a way back', async (path, title, backPath) => {
    const { history } = renderPage({ initialPath: path });

    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(screen.queryByTestId(APP_HEADER_TEST_SUBJECTS.title)).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('searchBoostNotFoundBack'));
    expect(history.location.pathname).toBe(backPath);
  });

  it('opens an index in Index Management, except on a modified click', async () => {
    const { locator } = renderPage({ initialPath: '/rules/catalog' });

    const link = await screen.findByRole('link', { name: 'catalog-products' });
    expect(link).toHaveAttribute(
      'href',
      '/app/management?page=index_details&indexName=catalog-products'
    );

    // Stands in for the browser opening a new tab, which jsdom can't do.
    const stopNavigation = (event: Event) => event.preventDefault();
    document.addEventListener('click', stopNavigation);
    fireEvent.click(link, { ctrlKey: true });
    document.removeEventListener('click', stopNavigation);
    expect(locator.navigateSync).not.toHaveBeenCalled();

    await userEvent.click(link);
    expect(locator.navigateSync).toHaveBeenCalledWith({
      page: 'index_details',
      indexName: 'catalog-products',
    });
  });

  it('shows index names as text to users who cannot open Index Management', async () => {
    renderPage({ initialPath: '/rules/catalog', canOpenIndexManagement: false });

    const names = await screen.findAllByTestId('searchBoostMatchName');
    expect(names.map(({ textContent }) => textContent)).toContain('catalog-products');
    expect(screen.queryByRole('link', { name: 'catalog-products' })).not.toBeInTheDocument();
  });

  it('shows data stream names as text to users who cannot open Index Management', async () => {
    renderPage({ initialPath: '/rules/web-logs', canOpenIndexManagement: false });

    const names = await screen.findAllByTestId('searchBoostMatchName');
    expect(names.map(({ textContent }) => textContent)).toContain('logs-nginx-default');
    expect(screen.queryByRole('link', { name: 'logs-nginx-default' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'logs-nginx-default' })).not.toBeInTheDocument();
  });

  it('opens a data stream in the flyout and loads again once it changed', async () => {
    const http = createHttp();
    const { history } = renderPage({ http, initialPath: '/rules/web-logs' });

    const link = await screen.findByRole('link', { name: 'logs-nginx-default' });
    expect(link).toHaveAttribute(
      'href',
      '/app/management?page=data_streams_details&dataStreamName=logs-nginx-default'
    );
    await userEvent.click(link);

    expect(screen.getByTestId('dataStreamFlyout')).toHaveTextContent('logs-nginx-default');
    expect(history.location.pathname).toBe('/rules/web-logs');

    await userEvent.click(getFlyoutButton('Close'));
    expect(screen.queryByTestId('dataStreamFlyout')).not.toBeInTheDocument();
    expect(http.get).toHaveBeenCalledTimes(2);
    expect(http.post).toHaveBeenCalledTimes(1);

    await userEvent.click(link);
    await userEvent.click(getFlyoutButton('Delete'));
    await waitFor(() => expect(http.get).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(http.post).toHaveBeenCalledTimes(2));
  });

  it('hides the old matches once loading again after a data stream change fails', async () => {
    const http = createHttp();
    renderPage({ http, initialPath: '/rules/web-logs' });
    await userEvent.click(await screen.findByRole('link', { name: 'logs-nginx-default' }));
    http.get.mockRejectedValue(fetchError({ statusCode: 500, message: 'Something broke' }));

    await userEvent.click(getFlyoutButton('Delete'));

    expect(await screen.findByTestId('searchBoostLoadError')).toHaveTextContent('Something broke');

    http.get.mockImplementation(() => new Promise(() => {}));
    await userEvent.click(screen.getByTestId('searchBoostLoadRetry'));

    expect(screen.getByTestId('searchBoostLoading')).toBeInTheDocument();
    expect(screen.queryByText('logs-nginx-default')).not.toBeInTheDocument();
  });

  it('switches tabs through the URL', async () => {
    const { history } = renderPage({ initialPath: '/profiles' });

    expect(await screen.findByTestId('searchBoostProfilesTable')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('searchBoostTab-rules'));

    expect(history.location.pathname).toBe('/rules');
    expect(await screen.findByTestId('searchBoostRulesTable')).toBeInTheDocument();
  });

  it('keeps the profile filter when the current tab is selected again', async () => {
    const { history } = renderPage({ initialPath: '/rules?profile=catalog-fast' });

    expect(await screen.findByTestId('searchBoostRulesCount')).toHaveTextContent(
      'Showing 1 of 1 boost rule'
    );
    await userEvent.click(screen.getByTestId('searchBoostTab-rules'));

    expect(history.location.search).toBe('?profile=catalog-fast');
    expect(screen.getByTestId('searchBoostRulesCount')).toHaveTextContent(
      'Showing 1 of 1 boost rule'
    );
  });

  it('opens the boost rules filtered by a profile from its rules using count', async () => {
    const { history } = renderPage({ initialPath: '/profiles' });

    const row = (await screen.findByRole('link', { name: 'catalog-fast' })).closest('tr')!;
    await userEvent.click(within(row).getByTestId('searchBoostProfileRulesLink'));

    expect(history.location.pathname).toBe('/rules');
    expect(history.location.search).toBe('?profile=catalog-fast');
    expect(await screen.findByText('catalog')).toBeInTheDocument();
    expect(screen.getByTestId('searchBoostRulesCount')).toHaveTextContent(
      'Showing 1 of 1 boost rule'
    );
  });

  it('shows the error in place of the page and loads again on Try again', async () => {
    const http = createHttp();
    http.get.mockRejectedValueOnce(fetchError({ statusCode: 500, message: 'Something broke' }));
    renderPage({ http });

    const error = await screen.findByTestId('searchBoostLoadError');
    expect(error).toHaveTextContent('Unable to load boost settings');
    expect(error).toHaveTextContent('Something broke');
    expect(screen.queryByTestId(APP_HEADER_TEST_SUBJECTS.title)).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('searchBoostLoadRetry'));

    expect(await screen.findByTestId('searchBoostRulesTable')).toBeInTheDocument();
  });

  it('shows the same error when Elasticsearch has the boost API turned off', async () => {
    const http = createHttp();
    http.get.mockRejectedValue(
      fetchError({ statusCode: 410, message: 'boost profile API is not enabled' })
    );
    renderPage({ http });

    const error = await screen.findByTestId('searchBoostLoadError');
    expect(error).toHaveTextContent('Unable to load boost settings');
    expect(error).toHaveTextContent('boost profile API is not enabled');
  });

  describe('deleting', () => {
    beforeEach(() => {
      showErrorToastMock.mockClear();
    });

    it('deletes a rule after showing what its indices fall back to', async () => {
      const { http, services } = renderPage({ initialPath: '/rules', canEdit: true });

      await clickRowAction('catalog', 'searchBoostDeleteRule');

      const modal = await screen.findByTestId('searchBoostDeleteRuleModal');
      expect(
        await within(modal).findByTestId('searchBoostDeleteRuleModalTableRow')
      ).toHaveTextContent(`catalog-productsdefault_indices${LABELED_PROFILE_NAME.defaultIndices}`);

      await userEvent.click(within(modal).getByRole('button', { name: 'Delete rule' }));

      await waitFor(() =>
        expect(screen.queryByTestId('searchBoostDeleteRuleModal')).not.toBeInTheDocument()
      );
      expect(http.delete).toHaveBeenCalledWith('/internal/search_boost/rules/catalog');
      expect(services.notifications.toasts.addSuccess).toHaveBeenCalledWith(
        'Deleted boost rule "catalog"'
      );
      await waitFor(() => expect(getRuleListRequests(http)).toHaveLength(2));
    });

    it('takes the deleted rule off the table while the lists load again', async () => {
      const { http } = renderPage({ initialPath: '/rules', canEdit: true });

      await clickRowAction('catalog', 'searchBoostDeleteRule');
      const modal = await screen.findByTestId('searchBoostDeleteRuleModal');
      await within(modal).findByTestId('searchBoostDeleteRuleModalTableRow');
      http.get.mockImplementation(() => new Promise(() => {}));
      await userEvent.click(within(modal).getByRole('button', { name: 'Delete rule' }));

      await waitFor(() =>
        expect(screen.queryByRole('link', { name: 'catalog' })).not.toBeInTheDocument()
      );
      expect(screen.getByRole('link', { name: 'web-logs' })).toBeInTheDocument();
      expect(getRuleListRequests(http)).toHaveLength(2);
    });

    it('deletes a profile along with the rules that use it', async () => {
      const { http, services } = renderPage({ initialPath: '/profiles', canEdit: true });

      await clickRowAction('catalog-fast', 'searchBoostDeleteProfile');

      const modal = await screen.findByTestId('searchBoostDeleteProfileModal');
      expect(await within(modal).findByTestId('searchBoostDeletedRule')).toHaveTextContent(
        'catalog'
      );
      await userEvent.click(
        within(modal).getByRole('button', { name: 'Delete 1 profile and 1 rule' })
      );

      await waitFor(() =>
        expect(services.notifications.toasts.addSuccess).toHaveBeenCalledWith(
          'Deleted boost profile "catalog-fast"'
        )
      );
      expect(http.delete).toHaveBeenCalledWith('/internal/search_boost/profiles/catalog-fast', {
        body: JSON.stringify({ ruleNames: ['catalog'] }),
      });
      expect(screen.queryByTestId('searchBoostDeleteProfileModal')).not.toBeInTheDocument();
    });

    it('deletes a rule from its details page and goes back to the rules', async () => {
      const { http, history } = renderPage({ initialPath: '/rules/catalog', canEdit: true });

      await userEvent.click(await openHeaderAction('searchBoostDetailsDeleteRule'));
      const modal = await screen.findByTestId('searchBoostDeleteRuleModal');
      await within(modal).findByTestId('searchBoostDeleteRuleModalTableRow');
      await userEvent.click(within(modal).getByRole('button', { name: 'Delete rule' }));

      await waitFor(() => expect(history.location.pathname).toBe('/rules'));
      expect(http.delete).toHaveBeenCalledWith('/internal/search_boost/rules/catalog');
    });

    it('deletes a profile from its details page and goes back to the profiles', async () => {
      const { http, history } = renderPage({
        initialPath: '/profiles/catalog-fast',
        canEdit: true,
      });

      await userEvent.click(await openHeaderAction('searchBoostDetailsDeleteProfile'));
      const modal = await screen.findByTestId('searchBoostDeleteProfileModal');
      await within(modal).findByTestId('searchBoostDeletedRule');
      await userEvent.click(
        within(modal).getByRole('button', { name: 'Delete 1 profile and 1 rule' })
      );

      await waitFor(() => expect(history.location.pathname).toBe('/profiles'));
      expect(http.delete).toHaveBeenCalledWith('/internal/search_boost/profiles/catalog-fast', {
        body: JSON.stringify({ ruleNames: ['catalog'] }),
      });
    });

    it.each([
      ['goes back to the rules when the user is still on the page', undefined, '/rules'],
      ['stays where the user went meanwhile', '/profiles', '/profiles'],
    ])(
      'deletes a rule again from the error toast of its details page and %s',
      async (_, pathMeanwhile, expectedPath) => {
        const http = createHttp();
        http.delete.mockRejectedValueOnce(
          createFetchError({
            response: new Response(null, { status: 500, statusText: 'Internal Server Error' }),
            body: { message: 'Something broke' },
          })
        );
        const { history, services } = renderPage({
          http,
          initialPath: '/rules/catalog',
          canEdit: true,
        });

        await userEvent.click(await openHeaderAction('searchBoostDetailsDeleteRule'));
        const modal = await screen.findByTestId('searchBoostDeleteRuleModal');
        await within(modal).findByTestId('searchBoostDeleteRuleModalTableRow');
        await userEvent.click(within(modal).getByRole('button', { name: 'Delete rule' }));
        await waitFor(() => expect(showErrorToastMock).toHaveBeenCalledTimes(1));
        expect(history.location.pathname).toBe('/rules/catalog');

        if (pathMeanwhile) {
          act(() => history.push(pathMeanwhile));
        }
        const [[, { onRetry }]] = showErrorToastMock.mock.calls;
        await act(async () => {
          await onRetry?.();
        });

        expect(services.notifications.toasts.addSuccess).toHaveBeenCalledWith(
          'Deleted boost rule "catalog"'
        );
        expect(history.location.pathname).toBe(expectedPath);
      }
    );

    it('stays on the profile after deleting one of its rules', async () => {
      const { http, history } = renderPage({
        initialPath: '/profiles/catalog-fast',
        canEdit: true,
      });

      await clickRowAction('catalog', 'searchBoostDeleteRule');
      const modal = await screen.findByTestId('searchBoostDeleteRuleModal');
      await within(modal).findByTestId('searchBoostDeleteRuleModalTableRow');
      await userEvent.click(within(modal).getByRole('button', { name: 'Delete rule' }));

      await waitFor(() =>
        expect(http.delete).toHaveBeenCalledWith('/internal/search_boost/rules/catalog')
      );
      expect(history.location.pathname).toBe('/profiles/catalog-fast');
    });

    it.each([
      ['a default rule', '/rules/default_indices', 'searchBoostRuleSettings', true],
      ['a rule to users who cannot edit', '/rules/catalog', 'searchBoostRuleSettings', false],
    ])(
      "doesn't offer deleting %s from its details page",
      async (_, path, settingsTestId, canEdit) => {
        renderPage({ initialPath: path, canEdit });

        expect(await screen.findByTestId(settingsTestId)).toBeInTheDocument();
        expect(screen.queryByTestId(APP_MENU_TEST_SUBJECTS.overflowButton)).not.toBeInTheDocument();
      }
    );

    it('offers only duplicating an Elastic-managed profile from its details page', async () => {
      renderPage({
        initialPath: `/profiles/${LABELED_PROFILE_NAME.defaultIndices}`,
        canEdit: true,
      });

      expect(await openHeaderAction('searchBoostDetailsDuplicateProfile')).toBeEnabled();
      expect(screen.queryByTestId('searchBoostDetailsDeleteProfile')).not.toBeInTheDocument();
    });

    it('offers deleting a custom rule once its details load', async () => {
      renderPage({ initialPath: '/rules/catalog', canEdit: true });

      expect(await openHeaderAction('searchBoostDetailsDeleteRule')).toBeEnabled();
    });

    it('disables deleting a profile that a default rule uses', async () => {
      const http = createHttp();
      const rules = [{ ...mockRules[0], boost_profile: 'catalog-fast' }];
      http.get.mockImplementation(async (path: unknown) =>
        path === PROFILES_API_PATH ? { profiles: mockProfiles } : { rules }
      );
      renderPage({ http, initialPath: '/profiles/catalog-fast', canEdit: true });

      const deleteItem = await openHeaderAction('searchBoostDetailsDeleteProfile');
      expect(deleteItem).toBeDisabled();

      fireEvent.mouseOver(deleteItem);
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        "The default rule for indices uses this profile, so it can't be deleted."
      );
    });
  });

  describe('creating and editing', () => {
    const SAVED_TEXT =
      'Changes take effect as resources are provisioned, which can take a while for larger projects.';

    beforeEach(() => {
      showErrorToastMock.mockClear();
    });

    // The form shows once what the flyout needs has loaded.
    const findRuleForm = async () => {
      const form = await screen.findByTestId('searchBoostRuleFlyoutForm');
      return within(form);
    };

    const getProfileInput = () =>
      within(screen.getByTestId('searchBoostRuleFlyoutProfile')).getByTestId('comboBoxSearchInput');

    const getPostedBody = (http: ReturnType<typeof createHttp>, path: string) => {
      const calls: unknown[][] = http.post.mock.calls;
      return JSON.parse(readBody(calls.find(([calledPath]) => calledPath === path)?.[1]));
    };

    it('creates a profile from the profiles tab and closes once it is saved', async () => {
      const { http, services } = renderPage({ initialPath: '/profiles', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostCreateProfile'));
      await userEvent.type(
        await screen.findByTestId('searchBoostProfileFlyoutName'),
        'catalog-slow'
      );
      await userEvent.click(screen.getByTestId('searchBoostProfileFlyoutSave-save'));

      await waitFor(() =>
        expect(screen.queryByTestId('searchBoostProfileFlyout')).not.toBeInTheDocument()
      );
      expect(http.get).toHaveBeenCalledWith(BOOST_LIMITS_API_PATH, {
        signal: expect.any(AbortSignal),
      });
      expect(http.post).toHaveBeenCalledWith(PROFILES_API_PATH, {
        body: JSON.stringify({
          name: 'catalog-slow',
          type: 'indices',
          min_boost: 1,
          max_boost: 20,
          prewarm: true,
          pinned: true,
        }),
      });
      expect(services.notifications.toasts.addSuccess).toHaveBeenCalledWith({
        title: 'Saved boost profile "catalog-slow"',
        text: SAVED_TEXT,
      });
      expect(
        await within(screen.getByTestId('searchBoostProfilesTable')).findByText('catalog-slow')
      ).toBeInTheDocument();
    });

    it('keeps the flyout open with the error on the name when the name is taken', async () => {
      const http = createHttp();
      http.post.mockRejectedValueOnce(
        createFetchError({
          response: new Response(null, { status: 409 }),
          body: { message: 'taken', attributes: { code: 'name_in_use' } },
        })
      );
      renderPage({ http, initialPath: '/profiles', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostCreateProfile'));
      await userEvent.type(
        await screen.findByTestId('searchBoostProfileFlyoutName'),
        'catalog-slow'
      );
      await userEvent.click(screen.getByTestId('searchBoostProfileFlyoutSave-save'));

      expect(
        await screen.findByText('A boost profile with this name already exists.')
      ).toBeInTheDocument();
      expect(screen.getByTestId('searchBoostProfileFlyout')).toBeInTheDocument();
      expect(showErrorToastMock).not.toHaveBeenCalled();
    });

    it('keeps the flyout open and shows other errors in a toast', async () => {
      const http = createHttp();
      http.put.mockRejectedValueOnce(
        createFetchError({
          response: new Response(null, { status: 404 }),
          body: { message: 'Boost rule [catalog] not found' },
        })
      );
      renderPage({ http, initialPath: '/rules', canEdit: true });

      await clickRowAction('catalog', 'searchBoostEditRule');
      await findRuleForm();
      await userEvent.click(screen.getByTestId('searchBoostRuleFlyoutSave'));

      await waitFor(() => expect(showErrorToastMock).toHaveBeenCalledTimes(1));
      expect(showErrorToastMock.mock.calls[0][1]).toEqual(
        expect.objectContaining({ title: 'Unable to save boost rule' })
      );
      expect(screen.getByTestId('searchBoostRuleFlyout')).toBeInTheDocument();
    });

    it('opens the rule flyout with the new profile selected after "Save and create rule"', async () => {
      renderPage({ initialPath: '/profiles', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostCreateProfile'));
      await userEvent.type(
        await screen.findByTestId('searchBoostProfileFlyoutName'),
        'catalog-slow'
      );
      await userEvent.click(screen.getByTestId('searchBoostProfileFlyoutSave-saveAndCreateRule'));

      const form = await findRuleForm();
      expect(form.getByText('Create boost rule')).toBeInTheDocument();
      expect(getProfileInput()).toHaveValue('catalog-slow');
      expect(screen.queryByTestId('searchBoostProfileFlyout')).not.toBeInTheDocument();
    });

    it('edits a rule from its row and closes once the changes are saved', async () => {
      const { http, services } = renderPage({ initialPath: '/rules', canEdit: true });

      await clickRowAction('catalog', 'searchBoostEditRule');
      const form = await findRuleForm();
      expect(form.getByText('Edit boost rule "catalog"')).toBeInTheDocument();
      expect(http.get).toHaveBeenCalledWith(TARGETS_API_PATH, { signal: expect.any(AbortSignal) });

      await userEvent.click(screen.getByTestId('searchBoostRuleFlyoutSave'));

      await waitFor(() =>
        expect(screen.queryByTestId('searchBoostRuleFlyout')).not.toBeInTheDocument()
      );
      expect(http.put).toHaveBeenCalledWith('/internal/search_boost/rules/catalog', {
        body: JSON.stringify({
          boost_profile: 'catalog-fast',
          index_pattern: 'catalog-*',
          priority: 10,
        }),
      });
      expect(services.notifications.toasts.addSuccess).toHaveBeenCalledWith({
        title: 'Saved boost rule "catalog"',
        text: SAVED_TEXT,
      });
    });

    it("offers only Edit on a default rule's row, which opens the project default form", async () => {
      renderPage({ initialPath: '/rules', canEdit: true });

      const defaultRow = await getRow('default_indices');
      expect(defaultRow.queryByTestId('searchBoostDuplicateRule')).toBeNull();
      expect(defaultRow.queryByTestId('searchBoostDeleteRule')).toBeNull();
      expect(defaultRow.queryByRole('button', { name: /^All actions/ })).toBeNull();
      expect(
        (await getRow('catalog')).getByRole('button', { name: /^All actions/ })
      ).toBeInTheDocument();

      await userEvent.click(defaultRow.getByTestId('searchBoostEditRule'));
      expect(await screen.findByTestId('searchBoostProjectDefaultFlyout-indices')).toBeVisible();
    });

    it("opens the project default form from a default rule's row on its profile's details page", async () => {
      renderPage({
        initialPath: `/profiles/${LABELED_PROFILE_NAME.defaultIndices}`,
        canEdit: true,
      });

      const rules = await screen.findByTestId('searchBoostProfileRulesTable');
      const defaultRow = within(
        within(rules).getByRole('link', { name: 'default_indices' }).closest('tr')!
      );
      await userEvent.click(defaultRow.getByTestId('searchBoostEditRule'));

      expect(await screen.findByTestId('searchBoostProjectDefaultFlyout-indices')).toBeVisible();
    });

    it('edits a profile from its details page, showing what it applies to', async () => {
      const { http } = renderPage({ initialPath: '/profiles/catalog-fast', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostDetailsEditProfile'));

      const flyout = await screen.findByTestId('searchBoostProfileFlyout');
      expect(
        await within(flyout).findByText('Edit boost profile "catalog-fast"')
      ).toBeInTheDocument();
      expect(within(flyout).getByTestId('searchBoostAppliesToCount')).toHaveTextContent(
        '2 indices'
      );
      expect(within(flyout).getByTestId('searchBoostAppliesToSize')).toHaveTextContent('1.4 GB');

      await userEvent.click(within(flyout).getByTestId('searchBoostProfileFlyoutSave-saveChanges'));

      await waitFor(() =>
        expect(http.put).toHaveBeenCalledWith(
          '/internal/search_boost/profiles/catalog-fast',
          expect.anything()
        )
      );
    });

    it('starts a new profile form without the name error of a profile saved before', async () => {
      const http = createHttp();
      http.post.mockRejectedValueOnce(
        createFetchError({
          response: new Response(null, { status: 409 }),
          body: { message: 'taken', attributes: { code: 'name_in_use' } },
        })
      );
      renderPage({ http, initialPath: '/rules', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostCreateRule'));
      const ruleForm = await findRuleForm();
      await userEvent.click(ruleForm.getByTestId('searchBoostRuleFlyoutCreateProfile'));
      await userEvent.type(screen.getByTestId('searchBoostProfileFlyoutName'), 'archive-slow');
      await userEvent.click(screen.getByTestId('searchBoostProfileFlyoutSave-saveAndUse'));
      expect(
        await screen.findByText('A boost profile with this name already exists.')
      ).toBeInTheDocument();

      await userEvent.click(await screen.findByTestId('searchBoostProfileFlyoutBack'));
      await userEvent.click(ruleForm.getByTestId('searchBoostRuleFlyoutCreateProfile'));

      expect(screen.getByTestId('searchBoostProfileFlyoutName')).toHaveValue('');
      expect(
        screen.queryByText('A boost profile with this name already exists.')
      ).not.toBeInTheDocument();
    });

    it('shows what a profile applies to while its size loads', async () => {
      const http = createHttp();
      http.post.mockReturnValue(new Promise(() => {}));
      renderPage({ http, initialPath: '/profiles/catalog-fast', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostDetailsEditProfile'));

      const flyout = await screen.findByTestId('searchBoostProfileFlyout');
      expect(await within(flyout).findByTestId('searchBoostAppliesToCount')).toHaveTextContent(
        '2 indices'
      );
      expect(within(flyout).getByTestId('searchBoostAppliesToSize')).toHaveTextContent('—');
    });

    describe('saving changes to a profile in use', () => {
      const editCatalogFast = async (http = createHttp()) => {
        const page = renderPage({ http, initialPath: '/profiles/catalog-fast', canEdit: true });
        await userEvent.click(await screen.findByTestId('searchBoostDetailsEditProfile'));
        const maxBoost = await screen.findByTestId('searchBoostProfileFlyoutMaxBoost-indices');
        await userEvent.clear(maxBoost);
        await userEvent.type(maxBoost, '10');
        await userEvent.click(screen.getByTestId('searchBoostProfileFlyoutSave-saveChanges'));
        return page;
      };

      it('lists what the changes affect, and goes back to the changes on Cancel', async () => {
        const { http } = await editCatalogFast();

        const modal = await screen.findByTestId('searchBoostUpdateProfileModal');
        expect(
          within(modal).getByRole('heading', { name: 'Update boost profile "catalog-fast"?' })
        ).toBeInTheDocument();
        expect(within(modal).getAllByTestId('searchBoostUpdateProfileModalTableRow')).toHaveLength(
          2
        );

        await userEvent.click(within(modal).getByRole('button', { name: 'Cancel' }));

        expect(screen.queryByTestId('searchBoostUpdateProfileModal')).not.toBeInTheDocument();
        expect(screen.getByTestId('searchBoostProfileFlyoutMaxBoost-indices')).toHaveValue(10);
        expect(http.put).not.toHaveBeenCalled();
      });

      it('saves the changes over the profile on Save', async () => {
        const { http } = await editCatalogFast();

        const modal = await screen.findByTestId('searchBoostUpdateProfileModal');
        await userEvent.click(within(modal).getByRole('button', { name: 'Save' }));

        await waitFor(() =>
          expect(screen.queryByTestId('searchBoostProfileFlyout')).not.toBeInTheDocument()
        );
        expect(http.put).toHaveBeenCalledWith(
          '/internal/search_boost/profiles/catalog-fast',
          expect.objectContaining({ body: expect.stringContaining('"max_boost":10') })
        );
        expect(http.post).not.toHaveBeenCalledWith(PROFILES_API_PATH, expect.anything());
      });

      it('saves the changes as a new profile, leaving the original as it was', async () => {
        const { http, services } = await editCatalogFast();

        const modal = await screen.findByTestId('searchBoostUpdateProfileModal');
        await userEvent.click(within(modal).getByTestId('searchBoostUpdateProfileSaveAsNew'));
        expect(screen.getByTestId('searchBoostSaveAsNewName')).toHaveValue('catalog-fast-copy');
        await userEvent.click(
          within(screen.getByTestId('searchBoostUpdateProfileModal')).getByRole('button', {
            name: 'Save',
          })
        );

        await waitFor(() =>
          expect(screen.queryByTestId('searchBoostProfileFlyout')).not.toBeInTheDocument()
        );
        expect(getPostedBody(http, PROFILES_API_PATH)).toEqual({
          name: 'catalog-fast-copy',
          type: 'indices',
          min_boost: 2,
          max_boost: 10,
          prewarm: true,
          pinned: false,
        });
        expect(http.put).not.toHaveBeenCalled();
        expect(services.notifications.toasts.addSuccess).toHaveBeenCalledWith({
          title: 'Saved boost profile "catalog-fast-copy"',
          text: 'No boost rules use it yet.',
        });
      });

      it('keeps the new name and shows the Elasticsearch error when it is taken', async () => {
        const http = createHttp();
        const post = http.post.getMockImplementation();
        // Another session creates the profile first, so the lists that load again include it.
        http.post.mockImplementation(async (...args) => {
          const result = await post?.(...args);
          const [path]: unknown[] = args;
          if (path === PROFILES_API_PATH) {
            throw createNameInUseError();
          }
          return result;
        });
        const getProfileListRequests = () =>
          http.get.mock.calls.filter(([path]: unknown[]) => path === PROFILES_API_PATH).length;
        await editCatalogFast(http);

        await userEvent.click(await screen.findByTestId('searchBoostUpdateProfileSaveAsNew'));
        const requestsBeforeSave = getProfileListRequests();
        await userEvent.click(
          within(screen.getByTestId('searchBoostUpdateProfileModal')).getByRole('button', {
            name: 'Save',
          })
        );

        await waitFor(() => expect(getProfileListRequests()).toBeGreaterThan(requestsBeforeSave));
        expect(screen.getByTestId('searchBoostSaveAsNewName')).toHaveValue('catalog-fast-copy');
        expect(
          screen.getByText('A boost profile with this name already exists.')
        ).toBeInTheDocument();
        expect(screen.getByTestId('searchBoostProfileFlyout')).toBeInTheDocument();
      });

      it('saves directly a data streams profile left as it was', async () => {
        const http = createHttp({ profiles: VALID_DATA_STREAMS_PROFILES });
        renderPage({ http, initialPath: '/profiles/logs-recent-week', canEdit: true });

        await userEvent.click(await screen.findByTestId('searchBoostDetailsEditProfile'));
        await userEvent.click(
          await screen.findByTestId('searchBoostProfileFlyoutSave-saveChanges')
        );

        await waitFor(() =>
          expect(http.put).toHaveBeenCalledWith(
            '/internal/search_boost/profiles/logs-recent-week',
            expect.anything()
          )
        );
        expect(screen.queryByTestId('searchBoostUpdateProfileModal')).not.toBeInTheDocument();
      });

      it('saves directly when the rules using the profile apply to nothing', async () => {
        const rules = mockRules.map((rule) =>
          rule.boost_profile === 'catalog-fast' ? { ...rule, matches: [] } : rule
        );
        const { http } = await editCatalogFast(createHttp({ rules }));

        await waitFor(() => expect(http.put).toHaveBeenCalled());
        expect(screen.queryByTestId('searchBoostUpdateProfileModal')).not.toBeInTheDocument();
      });
    });

    it('edits a rule from its details page', async () => {
      renderPage({ initialPath: '/rules/catalog', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostDetailsEditRule'));

      expect((await findRuleForm()).getByText('Edit boost rule "catalog"')).toBeInTheDocument();
    });

    it("creates a rule from a profile's page with the profile selected", async () => {
      renderPage({ initialPath: '/profiles/archive-cheap', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostProfileCreateRule'));

      await findRuleForm();
      expect(getProfileInput()).toHaveValue('archive-cheap');
    });

    const mockRuleSimulations = (
      http: ReturnType<typeof createHttp>,
      simulate: (rule: BoostRuleInput) => SimulateBoostResponse | Promise<never> | undefined
    ) =>
      http.post.mockImplementation(async (_path: unknown, options?: unknown) => {
        const body = JSON.parse(readBody(options) || '{}');
        if (!('rule' in body)) {
          return { storageSizes: {}, outrankedByRuleNames: {} };
        }
        return simulate(body.rule) ?? new Promise(() => {});
      });

    const getRuleSimulations = (http: ReturnType<typeof createHttp>) =>
      http.post.mock.calls
        .filter(([path]: unknown[]) => path === SIMULATE_API_PATH)
        .map(([, options]: unknown[]) => JSON.parse(readBody(options)))
        .filter((body) => 'rule' in body);

    const enterPattern = async (ruleForm: ReturnType<typeof within>, pattern: string) => {
      const field = ruleForm.getByTestId('searchBoostRuleFlyoutIndexPattern');
      await userEvent.clear(field);
      await userEvent.click(field);
      await userEvent.paste(pattern);
    };

    const CATALOG_SIMULATION: SimulateBoostResponse = {
      storageSizes: { 'catalog-products': 1_200_000_000 },
      outrankedByRuleNames: { 'catalog-archive-2025': 'old-archives' },
    };

    it('simulates the rule as entered, to show what it applies to', async () => {
      const http = createHttp();
      mockRuleSimulations(http, ({ index_pattern: pattern }) =>
        pattern === 'catalog-*' ? CATALOG_SIMULATION : undefined
      );
      renderPage({ http, initialPath: '/profiles/catalog-fast', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostProfileCreateRule'));
      const ruleForm = await findRuleForm();
      await enterPattern(ruleForm, 'catalog-*');

      await waitFor(() =>
        expect(ruleForm.getByTestId('searchBoostAppliesToSize')).toHaveTextContent('1.1 GB')
      );
      expect(ruleForm.getByTestId('searchBoostAppliesToCount')).toHaveTextContent('1 index');
      expect(ruleForm.getByTestId('searchBoostRuleTargetOutrankedBy')).toHaveTextContent(
        'old-archives'
      );
      expect(getRuleSimulations(http).at(-1)).toEqual({
        rule: {
          name: expect.stringMatching(/^search-boost-new-rule-[0-9a-f-]{36}$/),
          boost_profile: 'catalog-fast',
          index_pattern: 'catalog-*',
          priority: 0,
        },
      });
    });

    it('stops showing what outranks the rule once it changes, until it is simulated again', async () => {
      const http = createHttp();
      mockRuleSimulations(http, ({ index_pattern: pattern, priority }) =>
        pattern === 'catalog-*' && priority === 0 ? CATALOG_SIMULATION : undefined
      );
      renderPage({ http, initialPath: '/profiles/catalog-fast', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostProfileCreateRule'));
      const ruleForm = await findRuleForm();
      await enterPattern(ruleForm, 'catalog-*');
      expect(await ruleForm.findByTestId('searchBoostRuleTargetOutrankedBy')).toHaveTextContent(
        'old-archives'
      );

      await userEvent.type(ruleForm.getByTestId('searchBoostRuleFlyoutPriority'), '9');

      expect(ruleForm.queryByTestId('searchBoostRuleTargetOutrankedBy')).not.toBeInTheDocument();
      expect(ruleForm.getByTestId('searchBoostAppliesToLoading')).toBeInTheDocument();
    });

    it('shows a tie on the priority as soon as simulating the rule finds it', async () => {
      const http = createHttp();
      mockRuleSimulations(http, () =>
        Promise.reject(
          createFetchError({
            response: new Response(null, { status: 400 }),
            body: {
              message: 'tie',
              attributes: { code: 'priority_tie', tiedRuleName: 'catalog-wide' },
            },
          })
        )
      );
      renderPage({ http, initialPath: '/profiles/catalog-fast', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostProfileCreateRule'));
      const ruleForm = await findRuleForm();
      await enterPattern(ruleForm, 'catalog-*');

      expect(await ruleForm.findByText('Ties with rule "catalog-wide".')).toBeInTheDocument();
      expect(ruleForm.queryByTestId('searchBoostAppliesToFooter')).not.toBeInTheDocument();
    });

    it('shows "—" for what the rule applies to when it cannot be simulated', async () => {
      const http = createHttp();
      mockRuleSimulations(http, () =>
        Promise.reject(fetchError({ statusCode: 400, message: 'Bad request' }))
      );
      renderPage({ http, initialPath: '/profiles/catalog-fast', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostProfileCreateRule'));
      const ruleForm = await findRuleForm();
      await enterPattern(ruleForm, 'catalog-*');

      await waitFor(() =>
        expect(ruleForm.getByTestId('searchBoostAppliesToCount')).toHaveTextContent('—')
      );
      expect(ruleForm.getByTestId('searchBoostAppliesToSize')).toHaveTextContent('—');
    });

    it('stops showing the totals once the rule changes, until it is simulated again', async () => {
      const http = createHttp();
      mockRuleSimulations(http, ({ index_pattern: pattern }) =>
        pattern === 'logs-*'
          ? {
              storageSizes: { 'logs-nginx-default': PERIOD_SIZES.recent },
              periodSizes: { ...PERIOD_SIZES, standard: 0 },
              outrankedByRuleNames: {},
            }
          : undefined
      );
      renderPage({ http, initialPath: '/profiles/logs-recent-week', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostProfileCreateRule'));
      const ruleForm = await findRuleForm();
      await enterPattern(ruleForm, 'logs-*');
      const getRecentSize = () => ruleForm.getByTestId('searchBoostTimeline-period-recent-size');
      await waitFor(() => expect(getRecentSize()).toHaveTextContent('2 GB'));

      await enterPattern(ruleForm, 'logs-nginx-*');

      expect(getRecentSize()).toHaveTextContent('—');
      expect(ruleForm.getByTestId('searchBoostAppliesToLoading')).toBeInTheDocument();
    });

    it('creates a profile in place of the rule form, then goes back to the rule with it selected', async () => {
      const { http } = renderPage({ initialPath: '/rules', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostCreateRule'));
      const ruleForm = await findRuleForm();
      await userEvent.type(ruleForm.getByTestId('searchBoostRuleFlyoutName'), 'catalog-archive');
      await userEvent.click(ruleForm.getByTestId('searchBoostRuleFlyoutCreateProfile'));

      expect(
        screen.getByRole('heading', { name: 'Create boost profile for rule "catalog-archive"' })
      ).toBeInTheDocument();
      expect(screen.getByTestId('searchBoostRuleFlyoutForm')).not.toBeVisible();

      await userEvent.click(await screen.findByTestId('searchBoostProfileFlyoutBack'));

      expect(screen.getByTestId('searchBoostRuleFlyoutForm')).toBeVisible();
      expect(ruleForm.getByTestId('searchBoostRuleFlyoutName')).toHaveValue('catalog-archive');
      await waitFor(() =>
        expect(ruleForm.getByTestId('searchBoostRuleFlyoutCreateProfile')).toHaveFocus()
      );

      await userEvent.click(ruleForm.getByTestId('searchBoostRuleFlyoutCreateProfile'));
      await userEvent.type(screen.getByTestId('searchBoostProfileFlyoutName'), 'archive-slow');
      await userEvent.click(screen.getByTestId('searchBoostProfileFlyoutSave-saveAndUse'));

      await waitFor(() => expect(getProfileInput()).toHaveValue('archive-slow'));
      expect(screen.getByTestId('searchBoostRuleFlyoutForm')).toBeVisible();
      expect(screen.queryByTestId('searchBoostProfileFlyoutBack')).not.toBeInTheDocument();
      expect(http.post).toHaveBeenCalledWith(PROFILES_API_PATH, expect.anything());
    });

    const openProjectDefault = async (type: 'indices' | 'data_streams') => {
      await userEvent.click(await screen.findByTestId(`searchBoostEditProjectDefault-${type}`));
      await screen.findByTestId('searchBoostProjectDefaultForm');
      return within(screen.getByTestId(`searchBoostProjectDefaultFlyout-${type}`));
    };

    it('changes a project default to a custom profile, which the card then shows', async () => {
      const { http, services } = renderPage({ canEdit: true });

      const flyout = await openProjectDefault('indices');
      await userEvent.click(flyout.getByRole('radio', { name: /^Custom boost profile/ }));
      await userEvent.click(flyout.getByTestId('searchBoostProjectDefaultCustomSelect'));
      await userEvent.click(screen.getByRole('option', { name: 'archive-cheap' }));
      await userEvent.click(flyout.getByTestId('searchBoostProjectDefaultSave'));

      await waitFor(() =>
        expect(
          screen.queryByTestId('searchBoostProjectDefaultFlyout-indices')
        ).not.toBeInTheDocument()
      );
      expect(http.put).toHaveBeenCalledWith(
        '/internal/search_boost/rules/default_indices/boost_profile',
        { body: JSON.stringify({ boost_profile: 'archive-cheap' }) }
      );
      expect(services.notifications.toasts.addSuccess).toHaveBeenCalledWith({
        title: 'Saved the project default for indices',
        text: SAVED_TEXT,
      });
      const card = screen.getByTestId('searchBoostProjectDefault-indices');
      expect(within(card).getByTestId('searchBoostProjectDefaultValue-indices')).toHaveTextContent(
        'archive-cheap'
      );
      expect(card).toHaveTextContent('Using a selected custom boost profile.');
    });

    it('creates a profile in place of the project default form and selects it without saving the default', async () => {
      const { http, services } = renderPage({ canEdit: true });

      const flyout = await openProjectDefault('indices');
      await userEvent.click(flyout.getByTestId('searchBoostProjectDefaultCreateProfile'));

      expect(
        screen.getByRole('heading', { name: 'Create boost profile for the indices default' })
      ).toBeInTheDocument();
      expect(screen.queryByTestId('searchBoostProfileFlyoutType')).not.toBeInTheDocument();
      expect(screen.getByTestId('searchBoostProjectDefaultForm')).not.toBeVisible();

      await userEvent.type(screen.getByTestId('searchBoostProfileFlyoutName'), 'catalog-slow');
      await userEvent.click(screen.getByTestId('searchBoostProfileFlyoutSave-saveAndUseAsDefault'));

      await waitFor(() =>
        expect(screen.getByTestId('searchBoostProjectDefaultForm')).toBeVisible()
      );
      expect(flyout.getByRole('radio', { name: /^Custom boost profile/ })).toBeChecked();
      expect(flyout.getByTestId('searchBoostProjectDefaultCustomSelect')).toHaveTextContent(
        'catalog-slow'
      );
      expect(services.notifications.toasts.addSuccess).toHaveBeenCalledWith({
        title: 'Saved boost profile "catalog-slow"',
        text: SAVED_TEXT,
      });
      expect(http.put).not.toHaveBeenCalled();
    });

    it('stays on the profile form when going back while the profile saves', async () => {
      const http = createHttp();
      const post = http.post.getMockImplementation();
      http.post.mockImplementation(async (...args) => {
        const [path]: unknown[] = args;
        return path === PROFILES_API_PATH ? new Promise(() => {}) : post?.(...args);
      });
      renderPage({ http, canEdit: true });

      const flyout = await openProjectDefault('indices');
      await userEvent.click(flyout.getByTestId('searchBoostProjectDefaultCreateProfile'));
      await userEvent.type(screen.getByTestId('searchBoostProfileFlyoutName'), 'catalog-slow');
      await userEvent.click(screen.getByTestId('searchBoostProfileFlyoutSave-saveAndUseAsDefault'));
      await userEvent.click(await screen.findByTestId('searchBoostProfileFlyoutBack'));

      expect(
        screen.getByRole('heading', { name: 'Create boost profile for the indices default' })
      ).toBeInTheDocument();
      expect(screen.getByTestId('searchBoostProjectDefaultForm')).not.toBeVisible();
    });

    it('goes back to the project default form with the selection kept', async () => {
      renderPage({ canEdit: true });

      const flyout = await openProjectDefault('indices');
      await userEvent.click(flyout.getByRole('radio', { name: /^Custom boost profile/ }));
      await userEvent.click(flyout.getByTestId('searchBoostProjectDefaultCustomSelect'));
      await userEvent.click(screen.getByRole('option', { name: 'catalog-fast' }));
      await userEvent.click(flyout.getByTestId('searchBoostProjectDefaultCreateProfile'));
      await userEvent.click(await screen.findByTestId('searchBoostProfileFlyoutBack'));

      expect(screen.getByTestId('searchBoostProjectDefaultForm')).toBeVisible();
      expect(flyout.getByTestId('searchBoostProjectDefaultCustomSelect')).toHaveTextContent(
        'catalog-fast'
      );
      await waitFor(() =>
        expect(flyout.getByTestId('searchBoostProjectDefaultCreateProfile')).toHaveFocus()
      );
    });

    it('simulates the default rule with the selected profile for what it applies to', async () => {
      const http = createHttp();
      http.post.mockImplementation(async (path: unknown) =>
        path === SIMULATE_API_PATH
          ? {
              periodSizes: PERIOD_SIZES,
              storageSizes: { 'metrics-system-default': 4 * 1024 ** 3 },
              outrankedByRuleNames: {},
            }
          : {}
      );
      renderPage({ http, canEdit: true });
      const getSimulatedProfiles = () =>
        http.post.mock.calls
          .filter(([path]: unknown[]) => path === SIMULATE_API_PATH)
          .map(([, options]: unknown[]) => JSON.parse(readBody(options)).rule.boost_profile);

      const flyout = await openProjectDefault('data_streams');

      const footer = within(await flyout.findByTestId('searchBoostAppliesToFooter'));
      expect(footer.getByTestId('searchBoostAppliesToSize')).toHaveTextContent('4 GB');
      expect(footer.getByTestId('searchBoostTimeline-period-recent-size')).toHaveTextContent(
        '2 GB'
      );
      expect(getSimulatedProfiles()).toEqual([LABELED_PROFILE_NAME.defaultDataStreams7d]);

      await userEvent.click(flyout.getByRole('radio', { name: /^Custom boost profile/ }));
      await userEvent.click(flyout.getByTestId('searchBoostProjectDefaultCustomSelect'));
      await userEvent.click(screen.getByRole('option', { name: 'logs-recent-week' }));

      await waitFor(() =>
        expect(getSimulatedProfiles()).toEqual([
          LABELED_PROFILE_NAME.defaultDataStreams7d,
          'logs-recent-week',
        ])
      );
      expect(flyout.getByTestId('searchBoostAppliesToFooter')).toBeInTheDocument();
    });

    it('shows the footer as loading, then failed, while the newly selected profile is simulated', async () => {
      const http = createHttp();
      let rejectSimulation: (error: unknown) => void = () => {};
      http.post.mockImplementation(async (path: unknown, options?: unknown) => {
        if (path !== SIMULATE_API_PATH) {
          return {};
        }
        if (JSON.parse(readBody(options)).rule.boost_profile === 'logs-recent-week') {
          return new Promise((_resolve, reject) => {
            rejectSimulation = reject;
          });
        }
        return {
          periodSizes: PERIOD_SIZES,
          storageSizes: { 'metrics-system-default': 4 * 1024 ** 3 },
          outrankedByRuleNames: {},
        };
      });
      renderPage({ http, canEdit: true });

      const flyout = await openProjectDefault('data_streams');
      const footer = within(await flyout.findByTestId('searchBoostAppliesToFooter'));
      expect(await footer.findByTestId('searchBoostAppliesToSize')).toHaveTextContent('4 GB');

      await userEvent.click(flyout.getByRole('radio', { name: /^Custom boost profile/ }));
      await userEvent.click(flyout.getByTestId('searchBoostProjectDefaultCustomSelect'));
      await userEvent.click(screen.getByRole('option', { name: 'logs-recent-week' }));

      expect(await footer.findByTestId('searchBoostAppliesToLoading')).toBeInTheDocument();

      rejectSimulation(
        createFetchError({
          response: new Response(null, { status: 500 }),
          body: { message: 'Something broke' },
        })
      );

      await waitFor(() =>
        expect(footer.getByTestId('searchBoostAppliesToCount')).toHaveTextContent('—')
      );
      expect(footer.getByTestId('searchBoostAppliesToSize')).toHaveTextContent('—');
    });

    it('starts a new profile form from the project default without the name error of a profile saved before', async () => {
      const http = createHttp();
      const nameTakenError = createFetchError({
        response: new Response(null, { status: 409 }),
        body: { message: 'taken', attributes: { code: 'name_in_use' } },
      });
      http.post.mockImplementation(async (path: unknown) => {
        if (path === PROFILES_API_PATH) {
          throw nameTakenError;
        }
        return {};
      });
      renderPage({ http, canEdit: true });

      const flyout = await openProjectDefault('indices');
      await userEvent.click(flyout.getByTestId('searchBoostProjectDefaultCreateProfile'));
      await userEvent.type(screen.getByTestId('searchBoostProfileFlyoutName'), 'catalog-slow');
      await userEvent.click(screen.getByTestId('searchBoostProfileFlyoutSave-saveAndUseAsDefault'));
      expect(
        await screen.findByText('A boost profile with this name already exists.')
      ).toBeInTheDocument();

      await userEvent.click(await screen.findByTestId('searchBoostProfileFlyoutBack'));
      await userEvent.click(flyout.getByTestId('searchBoostProjectDefaultCreateProfile'));

      expect(screen.getByTestId('searchBoostProfileFlyoutName')).toHaveValue('');
      expect(
        screen.queryByText('A boost profile with this name already exists.')
      ).not.toBeInTheDocument();
    });

    it('keeps the project default flyout open and shows the error in a toast', async () => {
      const http = createHttp();
      http.put.mockRejectedValueOnce(
        createFetchError({
          response: new Response(null, { status: 500 }),
          body: { message: 'Something broke' },
        })
      );
      renderPage({ http, canEdit: true });

      const flyout = await openProjectDefault('data_streams');
      await userEvent.click(flyout.getByTestId('searchBoostProjectDefaultSave'));

      await waitFor(() => expect(showErrorToastMock).toHaveBeenCalledTimes(1));
      expect(showErrorToastMock.mock.calls[0][1]).toEqual(
        expect.objectContaining({ title: 'Unable to save project default' })
      );
      expect(
        screen.getByTestId('searchBoostProjectDefaultFlyout-data_streams')
      ).toBeInTheDocument();
    });

    it("opens the project default flyout from a default rule's details page", async () => {
      renderPage({ initialPath: '/rules/default_data_streams', canEdit: true });

      await userEvent.click(await screen.findByTestId('searchBoostDetailsEditRule'));

      expect(
        await screen.findByRole('heading', { name: 'Edit project default for data streams' })
      ).toBeInTheDocument();
      expect(screen.queryByTestId('searchBoostDetailsDeleteRule')).not.toBeInTheDocument();
    });

    it('duplicates a profile from its row under a suggested name, keeping its type', async () => {
      const { http, services } = renderPage({ initialPath: '/profiles', canEdit: true });

      await clickRowAction('catalog-fast', 'searchBoostDuplicateProfile');

      const flyout = within(await screen.findByTestId('searchBoostProfileFlyout'));
      expect(
        await flyout.findByRole('heading', { name: 'Duplicate boost profile "catalog-fast"' })
      ).toBeInTheDocument();
      expect(flyout.getByTestId('searchBoostProfileFlyoutName')).toHaveValue('catalog-fast-copy');
      expect(flyout.getByTestId('searchBoostProfileFlyoutType')).toHaveTextContent('Indices');
      expect(flyout.queryByTestId('searchBoostProfileFlyoutTypeSection')).not.toBeInTheDocument();
      expect(
        flyout.getByTestId('searchBoostProfileFlyoutSave-saveAndCreateRule')
      ).toBeInTheDocument();

      await userEvent.click(flyout.getByTestId('searchBoostProfileFlyoutSave-save'));

      await waitFor(() =>
        expect(screen.queryByTestId('searchBoostProfileFlyout')).not.toBeInTheDocument()
      );
      expect(getPostedBody(http, PROFILES_API_PATH)).toEqual({
        name: 'catalog-fast-copy',
        type: 'indices',
        min_boost: 2,
        max_boost: 8.5,
        prewarm: true,
        pinned: false,
      });
      expect(services.notifications.toasts.addSuccess).toHaveBeenCalledWith({
        title: 'Saved boost profile "catalog-fast-copy"',
        text: SAVED_TEXT,
      });
      expect(
        await within(screen.getByTestId('searchBoostProfilesTable')).findByText('catalog-fast-copy')
      ).toBeInTheDocument();
    });

    it('duplicates a data streams profile from its row, keeping its settings', async () => {
      const { http } = renderPage({
        http: createHttp({ profiles: VALID_DATA_STREAMS_PROFILES }),
        initialPath: '/profiles',
        canEdit: true,
      });

      await clickRowAction('logs-recent-week', 'searchBoostDuplicateProfile');

      const flyout = within(await screen.findByTestId('searchBoostProfileFlyout'));
      expect(await flyout.findByTestId('searchBoostProfileFlyoutName')).toHaveValue(
        'logs-recent-week-copy'
      );
      expect(flyout.getByTestId('searchBoostProfileFlyoutType')).toHaveTextContent('Data streams');
      await userEvent.click(flyout.getByTestId('searchBoostProfileFlyoutSave-save'));

      await waitFor(() =>
        expect(screen.queryByTestId('searchBoostProfileFlyout')).not.toBeInTheDocument()
      );
      expect(getPostedBody(http, PROFILES_API_PATH)).toEqual({
        name: 'logs-recent-week-copy',
        type: 'data_streams',
        recent: { min_boost: DATA_STREAMS_MIN, max_boost: DATA_STREAMS_MAX, max_age: '1d' },
        standard: { min_boost: DATA_STREAMS_MIN, max_boost: DATA_STREAMS_MAX, max_age: '7d' },
        background: { min_boost: DATA_STREAMS_MIN, max_boost: DATA_STREAMS_MAX },
      });
    });

    it('duplicates an Elastic-managed profile from its details page as a custom one', async () => {
      // A new profile can't start with the `_` of converted profiles.
      const copyName = `${LABELED_PROFILE_NAME.defaultIndices.replace(/^_/, '')}-copy`;
      const { http } = renderPage({
        initialPath: `/profiles/${LABELED_PROFILE_NAME.defaultIndices}`,
        canEdit: true,
      });

      await userEvent.click(await openHeaderAction('searchBoostDetailsDuplicateProfile'));
      const flyout = within(await screen.findByTestId('searchBoostProfileFlyout'));
      expect(await flyout.findByTestId('searchBoostProfileFlyoutName')).toHaveValue(copyName);
      await userEvent.click(flyout.getByTestId('searchBoostProfileFlyoutSave-save'));

      await waitFor(() =>
        expect(getPostedBody(http, PROFILES_API_PATH)).toMatchObject({
          name: copyName,
          type: 'indices',
        })
      );
    });

    it('duplicates a rule from its row, offering only profiles of its type', async () => {
      const { http, services } = renderPage({ initialPath: '/rules', canEdit: true });

      await clickRowAction('catalog', 'searchBoostDuplicateRule');

      const form = await findRuleForm();
      expect(form.getByText('Duplicate boost rule "catalog"')).toBeInTheDocument();
      expect(form.getByTestId('searchBoostRuleFlyoutName')).toHaveValue('catalog-copy');
      expect(getProfileInput()).toHaveValue('catalog-fast');
      expect(
        form.getByText("Lists only indices profiles, since a duplicate keeps the rule's type.")
      ).toBeInTheDocument();

      // The copy keeps the source's pattern and priority, which Elasticsearch rejects as a tie.
      const priority = form.getByTestId('searchBoostRuleFlyoutPriority');
      await userEvent.clear(priority);
      await userEvent.type(priority, '11');
      await userEvent.click(form.getByTestId('searchBoostRuleFlyoutSave'));

      await waitFor(() =>
        expect(screen.queryByTestId('searchBoostRuleFlyout')).not.toBeInTheDocument()
      );
      expect(getPostedBody(http, RULES_API_PATH)).toEqual({
        name: 'catalog-copy',
        boost_profile: 'catalog-fast',
        index_pattern: 'catalog-*',
        priority: 11,
      });
      expect(services.notifications.toasts.addSuccess).toHaveBeenCalledWith({
        title: 'Created boost rule "catalog-copy"',
        text: SAVED_TEXT,
      });
    });

    it('shows the tie with the rule a duplicate is copied from', async () => {
      const http = createHttp();
      mockRuleSimulations(http, () =>
        Promise.reject(
          createFetchError({
            response: new Response(null, { status: 400 }),
            body: {
              message: 'tie',
              attributes: { code: 'priority_tie', tiedRuleName: 'catalog' },
            },
          })
        )
      );
      renderPage({ http, initialPath: '/rules', canEdit: true });

      await clickRowAction('catalog', 'searchBoostDuplicateRule');

      const form = await findRuleForm();
      expect(await form.findByText('Ties with rule "catalog".')).toBeInTheDocument();
    });

    it("shows Elasticsearch's error on the name when a duplicate's name was taken meanwhile", async () => {
      const http = createHttp();
      rejectNameInUse(http, RULES_API_PATH);
      renderPage({ http, initialPath: '/rules/catalog', canEdit: true });

      await userEvent.click(await openHeaderAction('searchBoostDetailsDuplicateRule'));
      const form = await findRuleForm();
      await userEvent.click(form.getByTestId('searchBoostRuleFlyoutSave'));

      expect(
        await form.findByText('A boost rule with this name already exists.')
      ).toBeInTheDocument();
      expect(screen.getByTestId('searchBoostRuleFlyout')).toBeInTheDocument();
    });

    it('offers no duplicating of a default rule from its details page', async () => {
      renderPage({ initialPath: '/rules/default_indices', canEdit: true });

      expect(await screen.findByTestId('searchBoostDetailsEditRule')).toBeInTheDocument();
      expect(screen.queryByTestId(APP_MENU_TEST_SUBJECTS.overflowButton)).not.toBeInTheDocument();
    });

    it('shows the error in the flyout when what it needs fails to load', async () => {
      renderPage({
        http: createHttp({ failingPath: BOOST_LIMITS_API_PATH }),
        initialPath: '/profiles',
        canEdit: true,
      });

      await userEvent.click(await screen.findByTestId('searchBoostCreateProfile'));

      const flyout = await screen.findByTestId('searchBoostProfileFlyout');
      expect(await within(flyout).findByTestId('searchBoostLoadError')).toHaveTextContent(
        'Something broke'
      );
      expect(within(flyout).getByText('Create boost profile')).toBeInTheDocument();
    });

    it('offers no creating or editing to users who cannot edit', async () => {
      const { unmount } = renderPage({ initialPath: '/profiles' });

      expect(await screen.findByTestId('searchBoostProfilesTable')).toBeInTheDocument();
      expect(screen.queryByTestId('searchBoostCreateProfile')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();

      unmount();
      contentListQueryClient.clear();
      renderPage({ initialPath: '/rules/catalog' });

      expect(await screen.findByTestId('searchBoostRuleSettings')).toBeInTheDocument();
      expect(screen.queryByTestId('searchBoostDetailsEditRule')).not.toBeInTheDocument();
    });
  });
});

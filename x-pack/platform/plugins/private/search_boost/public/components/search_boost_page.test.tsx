/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createMemoryHistory } from 'history';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { APP_HEADER_TEST_SUBJECTS, APP_MENU_TEST_SUBJECTS } from '@kbn/app-header';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { contentListQueryClient } from '@kbn/content-list-provider';
import { coreMock, httpServiceMock } from '@kbn/core/public/mocks';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { Router } from '@kbn/shared-ux-router';
import { PROFILES_API_PATH, RULES_API_PATH, SIMULATE_API_PATH } from '../../common/constants';
import { getProfileDeletedRulesApiPath, getRuleFallbacksApiPath } from '../../common/api_paths';
import type { GetProfileDeletedRulesResponse, GetRuleFallbacksResponse } from '../../common/types';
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

const showErrorToastMock = jest.mocked(showErrorToast);

const CATALOG_FALLBACKS: GetRuleFallbacksResponse = {
  fallbacks: [
    {
      name: 'catalog-products',
      nextRuleName: 'default_indices',
      nextProfileName: 'default_indices',
    },
  ],
};

const CATALOG_FAST_DELETED_RULES: GetProfileDeletedRulesResponse = {
  rules: [{ name: 'catalog', fallbacks: CATALOG_FALLBACKS.fallbacks }],
};

const PERIOD_SIZES = { recent: 2_147_483_648, standard: 524_288_000, background: 0 };

const createHttp = ({ rules = mockRules }: { rules?: BoostRuleListItem[] } = {}) => {
  const http = httpServiceMock.createStartContract();
  http.get.mockImplementation(async (path: unknown) => {
    switch (path) {
      case PROFILES_API_PATH:
        return { profiles: mockProfiles };
      case getRuleFallbacksApiPath('catalog'):
        return CATALOG_FALLBACKS;
      case getProfileDeletedRulesApiPath('catalog-fast'):
        return CATALOG_FAST_DELETED_RULES;
      default:
        return { rules };
    }
  });
  http.post.mockResolvedValue({ periodSizes: PERIOD_SIZES, storageSizes: {} });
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

const fetchError = (body: object) => Object.assign(new Error('Request failed'), { body });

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
      'Default'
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

  // Editing the project defaults isn't connected yet.
  it('shows no Edit button on the project defaults to editors', async () => {
    renderPage({ canEdit: true });

    const section = await screen.findByTestId('searchBoostProjectDefaults');
    expect(
      within(section).queryByTestId(/^searchBoostEditProjectDefault-/)
    ).not.toBeInTheDocument();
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

    // Delete is each row's only action for now, so it isn't in an "All actions" menu.
    const openDelete = async (name: string, testId: string) => {
      const row = (await screen.findByRole('link', { name })).closest('tr')!;
      await userEvent.click(within(row).getByTestId(testId));
    };

    const openHeaderDelete = async (testId: string) => {
      await userEvent.click(await screen.findByTestId(APP_MENU_TEST_SUBJECTS.overflowButton));
      return screen.findByTestId(testId);
    };

    it('deletes a rule after showing what its indices fall back to', async () => {
      const { http, services } = renderPage({ initialPath: '/rules', canEdit: true });

      await openDelete('catalog', 'searchBoostDeleteRule');

      const modal = await screen.findByTestId('searchBoostDeleteRuleModal');
      expect(
        await within(modal).findByTestId('searchBoostDeleteRuleModalTableRow')
      ).toHaveTextContent('catalog-productsdefault_indicesdefault_indices');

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

      await openDelete('catalog', 'searchBoostDeleteRule');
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

      await openDelete('catalog-fast', 'searchBoostDeleteProfile');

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

      await userEvent.click(await openHeaderDelete('searchBoostDetailsDeleteRule'));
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

      await userEvent.click(await openHeaderDelete('searchBoostDetailsDeleteProfile'));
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

        await userEvent.click(await openHeaderDelete('searchBoostDetailsDeleteRule'));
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

      await openDelete('catalog', 'searchBoostDeleteRule');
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
      [
        'an Elastic-managed profile',
        '/profiles/default_indices',
        'searchBoostProfileSettings',
        true,
      ],
      ['a rule to users who cannot edit', '/rules/catalog', 'searchBoostRuleSettings', false],
    ])(
      "doesn't offer deleting %s from its details page",
      async (_, path, settingsTestId, canEdit) => {
        renderPage({ initialPath: path, canEdit });

        expect(await screen.findByTestId(settingsTestId)).toBeInTheDocument();
        expect(screen.queryByTestId(APP_MENU_TEST_SUBJECTS.overflowButton)).not.toBeInTheDocument();
      }
    );

    it('offers deleting a custom rule once its details load', async () => {
      renderPage({ initialPath: '/rules/catalog', canEdit: true });

      expect(await openHeaderDelete('searchBoostDetailsDeleteRule')).toBeEnabled();
    });

    it('disables deleting a profile that a default rule uses', async () => {
      const http = createHttp();
      const rules = [{ ...mockRules[0], boost_profile: 'catalog-fast' }];
      http.get.mockImplementation(async (path: unknown) =>
        path === PROFILES_API_PATH ? { profiles: mockProfiles } : { rules }
      );
      renderPage({ http, initialPath: '/profiles/catalog-fast', canEdit: true });

      const deleteItem = await openHeaderDelete('searchBoostDetailsDeleteProfile');
      expect(deleteItem).toBeDisabled();

      fireEvent.mouseOver(deleteItem);
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        "The default rule for indices uses this profile, so it can't be deleted."
      );
    });
  });
});

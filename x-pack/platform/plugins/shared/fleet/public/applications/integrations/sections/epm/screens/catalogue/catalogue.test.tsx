/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';

import type { IntegrationCardItem } from '../home';
import type { CategoryFacet } from '../home/category_facets';

import { Catalogue } from './catalogue';

const mockUseAvailablePackages = jest.fn();
const mockUseGetSettingsQuery = jest.fn();
const mockUseAuthz = jest.fn();
const mockUseLocalSearch = jest.fn();
const mockGridColumn = jest.fn();
const mockUseAgentless = jest.fn();

jest.mock(
  '../../../../../fleet/sections/agent_policy/create_package_policy_page/single_page_layout/hooks/setup_technology',
  () => ({ useAgentless: () => mockUseAgentless() })
);

jest.mock('../../components/no_epr_callout', () => ({
  NoEprCallout: ({ statusCode }: { statusCode?: number }) => (
    <div data-test-subj="noEprCallout">{statusCode}</div>
  ),
}));

jest.mock('../../../../../../components/package_icon', () => ({
  CardIcon: () => null,
}));

// The grid is virtualised, which jsdom can't lay out: render its cards as buttons.
jest.mock('../../components/package_list_grid/grid', () => ({
  GridColumn: (props: { list: IntegrationCardItem[]; isLoading: boolean }) => {
    mockGridColumn(props);
    return props.isLoading ? (
      <div data-test-subj="gridLoading" />
    ) : (
      <div data-test-subj="fleetCatalogueGrid">
        {props.list.map(({ id, title, onCardClick }) => (
          <button key={id} data-test-subj={`integration-card:${id}`} onClick={onCardClick}>
            {title}
          </button>
        ))}
      </div>
    );
  },
}));

jest.mock('../home/hooks/use_available_packages', () => ({
  useAvailablePackages: (params: unknown) => mockUseAvailablePackages(params),
}));

jest.mock('../../../../hooks', () => {
  const { hasSearchWords, searchIdField, useLocalSearch } = jest.requireActual(
    '../../../../hooks/use_local_search'
  );
  return {
    hasSearchWords,
    searchIdField,
    useAuthz: () => mockUseAuthz(),
    useGetSettingsQuery: (options: unknown) => mockUseGetSettingsQuery(options),
    useLocalSearch: (packageList: unknown[], isInitialLoading: boolean) => {
      mockUseLocalSearch(packageList);
      return useLocalSearch(packageList, isInitialLoading);
    },
  };
});

const card = (overrides: Partial<IntegrationCardItem>): IntegrationCardItem => ({
  id: 'epr:mysql',
  name: 'mysql',
  title: 'MySQL',
  description: 'Collect MySQL metrics',
  version: '1.2.0',
  integration: '',
  categories: ['datastore'],
  icons: [],
  url: '/app/integrations/detail/mysql-1.2.0',
  ...overrides,
});

const nginx = card({
  id: 'epr:nginx',
  name: 'nginx',
  title: 'Nginx',
  description: 'Collect logs and metrics from Nginx',
  categories: ['web'],
});
const nginxOtel = card({
  id: 'epr:nginx_otel',
  name: 'nginx_otel',
  title: 'Nginx OpenTelemetry',
  description: 'Collect Nginx data with OpenTelemetry',
  version: '0.1.0',
  categories: ['web', 'observability'],
});
const nginxCollection = card({
  id: 'collection:nginx',
  name: 'nginx',
  title: 'Nginx',
  description: 'Choose from ECS-based or OTel-based collection.',
  version: '',
  categories: ['web', 'observability'],
  isCollectionCard: true,
  groupMembers: [nginx, nginxOtel],
  searchableContent: 'nginx Nginx nginx_otel Nginx OpenTelemetry',
});
const awsCloudtrail = card({
  id: 'epr:aws-cloudtrail',
  name: 'aws',
  title: 'AWS CloudTrail',
  description: 'Collect CloudTrail logs',
  version: '3.0.0',
  integration: 'cloudtrail',
  categories: ['aws', 'security'],
});
const mysql = card({});

const allCards = [awsCloudtrail, mysql, nginxCollection];

const allCategories: CategoryFacet[] = [
  { id: '', title: 'All categories', count: 0 },
  { id: 'aws', title: 'AWS', count: 0 },
  { id: 'datastore', title: 'Datastore', count: 0 },
  { id: 'observability', title: 'Observability', count: 0 },
  { id: 'security', title: 'Security', count: 0 },
  { id: 'web', title: 'Web', count: 0 },
  { id: 'empty', title: 'Empty', count: 0 },
];

const availablePackages = (overrides: Record<string, unknown> = {}) => ({
  allCards,
  allCategories,
  isLoading: false,
  isLoadingAllPackages: false,
  isLoadingCategories: false,
  eprPackageLoadingError: undefined,
  eprCategoryLoadingError: undefined,
  ...overrides,
});

describe('Catalogue', () => {
  const onSelect = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAuthz.mockReturnValue({ fleet: { readSettings: true } });
    mockUseGetSettingsQuery.mockReturnValue({ data: undefined, isFetched: true });
    mockUseAvailablePackages.mockReturnValue(availablePackages());
    mockUseAgentless.mockReturnValue({ isAgentlessEnabled: true });
  });

  const renderCatalogue = (props: Partial<React.ComponentProps<typeof Catalogue>> = {}) =>
    render(
      <I18nProvider>
        <Catalogue onSelect={onSelect} {...props} />
      </I18nProvider>
    );

  const shownCardIds = () =>
    screen
      .queryAllByTestId(/^integration-card:/)
      .map((element) => element.getAttribute('data-test-subj')?.replace('integration-card:', ''));

  const categoryButton = (id: string) => screen.getByTestId(`epmList.categories.${id}`);
  const categoryCount = (id: string) =>
    within(categoryButton(id)).queryByText(/^\d+$/)?.textContent;

  it('shows every card without presets, grouping collections, and asks only for packages', () => {
    renderCatalogue();

    expect(shownCardIds()).toEqual(['epr:aws-cloudtrail', 'epr:mysql', 'collection:nginx']);
    expect(mockUseAvailablePackages).toHaveBeenCalledWith({
      prereleaseIntegrationsEnabled: false,
      enableCollectionGrouping: true,
      includeCustomIntegrations: false,
      enableOnboardingOverride: false,
      allowedDeploymentModes: undefined,
    });
  });

  it('virtualises the grid against its own scroll container', () => {
    renderCatalogue();

    const { scrollElementId } = mockGridColumn.mock.calls.at(-1)[0];
    expect(document.getElementById(scrollElementId)).toContainElement(
      screen.getByTestId('fleetCatalogueGrid')
    );
  });

  it('follows the prerelease setting', () => {
    mockUseGetSettingsQuery.mockReturnValue({
      data: { item: { prerelease_integrations_enabled: true } },
      isFetched: true,
    });

    renderCatalogue();

    expect(mockUseGetSettingsQuery).toHaveBeenCalledWith({ enabled: true });
    expect(mockUseAvailablePackages).toHaveBeenCalledWith(
      expect.objectContaining({ prereleaseIntegrationsEnabled: true })
    );
  });

  it('waits for the settings before loading packages', () => {
    mockUseGetSettingsQuery.mockReturnValue({ data: undefined, isFetched: false });

    renderCatalogue();

    expect(screen.getByTestId('fleetCatalogueLoading')).toBeInTheDocument();
    expect(mockUseAvailablePackages).not.toHaveBeenCalled();
  });

  it('does not wait for settings the user cannot read', () => {
    mockUseAuthz.mockReturnValue({ fleet: { readSettings: false } });
    mockUseGetSettingsQuery.mockReturnValue({ data: undefined, isFetched: false });

    renderCatalogue();

    expect(mockUseGetSettingsQuery).toHaveBeenCalledWith({ enabled: false });
    expect(mockUseAvailablePackages).toHaveBeenCalledWith(
      expect.objectContaining({ prereleaseIntegrationsEnabled: false })
    );
    expect(shownCardIds()).toEqual(['epr:aws-cloudtrail', 'epr:mysql', 'collection:nginx']);
  });

  it('hides deprecated integrations and content packs', () => {
    mockUseAvailablePackages.mockReturnValue(
      availablePackages({
        allCards: [
          ...allCards,
          card({ id: 'epr:old', name: 'old', isDeprecated: true }),
          card({ id: 'epr:dashboards', name: 'dashboards', type: 'content' }),
        ],
      })
    );

    renderCatalogue();

    expect(shownCardIds()).toEqual(['epr:aws-cloudtrail', 'epr:mysql', 'collection:nginx']);
  });

  it('starts with the initial search and filters as the user types', () => {
    renderCatalogue({ initialSearch: 'cloudtrail' });

    expect(screen.getByTestId('fleetCatalogueSearch')).toHaveValue('cloudtrail');
    expect(shownCardIds()).toEqual(['epr:aws-cloudtrail']);

    fireEvent.change(screen.getByTestId('fleetCatalogueSearch'), { target: { value: 'mysql' } });
    expect(shownCardIds()).toEqual(['epr:mysql']);

    fireEvent.change(screen.getByTestId('fleetCatalogueSearch'), { target: { value: '' } });
    expect(shownCardIds()).toEqual(['epr:aws-cloudtrail', 'epr:mysql', 'collection:nginx']);
  });

  it('shows every card when the search has no words to match', () => {
    renderCatalogue({ initialSearch: '!!' });

    expect(shownCardIds()).toEqual(['epr:aws-cloudtrail', 'epr:mysql', 'collection:nginx']);
  });

  it('lists the categories with integrations, counting the search results', () => {
    renderCatalogue();

    expect(screen.queryByTestId('epmList.categories.empty')).not.toBeInTheDocument();
    expect(categoryCount('')).toBe('3');
    expect(categoryCount('web')).toBe('1');

    fireEvent.change(screen.getByTestId('fleetCatalogueSearch'), { target: { value: 'mysql' } });
    expect(categoryCount('')).toBe('1');
    expect(categoryCount('datastore')).toBe('1');
    expect(screen.queryByTestId('epmList.categories.web')).not.toBeInTheDocument();
  });

  it('filters by the selected category, and shows every card again for all categories', () => {
    renderCatalogue();

    fireEvent.click(categoryButton('security'));
    expect(shownCardIds()).toEqual(['epr:aws-cloudtrail']);

    // A collection with one member in the category shows that member.
    fireEvent.click(categoryButton('observability'));
    expect(shownCardIds()).toEqual(['epr:nginx_otel']);

    fireEvent.click(categoryButton(''));
    expect(shownCardIds()).toEqual(['epr:aws-cloudtrail', 'epr:mysql', 'collection:nginx']);
  });

  it('restricts cards and categories to the preset categories', () => {
    renderCatalogue({ presetFilters: { categories: ['security', 'datastore'] } });

    expect(shownCardIds()).toEqual(['epr:aws-cloudtrail', 'epr:mysql']);
    expect(screen.queryByTestId('epmList.categories.web')).not.toBeInTheDocument();
  });

  it('does not rebuild the search index when the host passes the same preset categories again', () => {
    const { rerender } = renderCatalogue({ presetFilters: { categories: ['web'] } });
    rerender(
      <I18nProvider>
        <Catalogue onSelect={onSelect} presetFilters={{ categories: ['web'] }} />
      </I18nProvider>
    );

    const [[first], [second]] = mockUseLocalSearch.mock.calls;
    expect(second).toBe(first);
  });

  it('passes the allowed deployment modes to the hook, keeping the same array across renders', () => {
    const { rerender } = renderCatalogue({ allowedDeploymentModes: ['agentless'] });
    rerender(
      <I18nProvider>
        <Catalogue onSelect={onSelect} allowedDeploymentModes={['agentless']} />
      </I18nProvider>
    );

    const [[first], [second]] = mockUseAvailablePackages.mock.calls;
    expect(first.allowedDeploymentModes).toEqual(['agentless']);
    expect(second.allowedDeploymentModes).toBe(first.allowedDeploymentModes);
  });

  it('reports the selected package and integration', () => {
    renderCatalogue();

    fireEvent.click(screen.getByText('AWS CloudTrail'));
    expect(onSelect).toHaveBeenLastCalledWith({
      pkgName: 'aws',
      pkgVersion: '3.0.0',
      integration: 'cloudtrail',
    });

    fireEvent.click(screen.getByText('MySQL'));
    expect(onSelect).toHaveBeenLastCalledWith({ pkgName: 'mysql', pkgVersion: '1.2.0' });
  });

  it('lists the variants of a collection, reports the picked one and goes back', () => {
    renderCatalogue();

    fireEvent.click(screen.getByTestId('integration-card:collection:nginx'));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByTestId('fleetCatalogueGrid')).not.toBeInTheDocument();
    const collection = screen.getByTestId('fleetCatalogueCollection');
    expect(within(collection).getByText(nginxCollection.description)).toBeInTheDocument();
    expect(screen.getByTestId('fleetCatalogueCollectionBack')).toHaveFocus();

    fireEvent.click(within(collection).getByText('Nginx OpenTelemetry'));
    expect(onSelect).toHaveBeenLastCalledWith({ pkgName: 'nginx_otel', pkgVersion: '0.1.0' });

    fireEvent.click(screen.getByTestId('fleetCatalogueCollectionBack'));
    expect(screen.queryByTestId('fleetCatalogueCollection')).not.toBeInTheDocument();
    expect(shownCardIds()).toEqual(['epr:aws-cloudtrail', 'epr:mysql', 'collection:nginx']);
  });

  it('keeps the search and category while a collection is open', () => {
    renderCatalogue({ initialSearch: 'collect' });

    fireEvent.click(categoryButton('web'));
    expect(shownCardIds()).toEqual(['collection:nginx']);
    fireEvent.click(screen.getByTestId('integration-card:collection:nginx'));
    fireEvent.click(screen.getByTestId('fleetCatalogueCollectionBack'));

    expect(screen.getByTestId('fleetCatalogueSearch')).toHaveValue('collect');
    expect(shownCardIds()).toEqual(['collection:nginx']);
  });

  it('keeps the selected category when the search leaves it empty', () => {
    renderCatalogue();

    fireEvent.click(categoryButton('security'));
    fireEvent.change(screen.getByTestId('fleetCatalogueSearch'), { target: { value: 'mysql' } });

    expect(categoryCount('security')).toBe('0');
    expect(screen.getByTestId('fleetCatalogueEmpty')).toBeInTheDocument();
  });

  it('searches the integrations while the categories are still loading', () => {
    mockUseAvailablePackages.mockReturnValue(
      availablePackages({
        allCategories: [allCategories[0]],
        isLoading: true,
        isLoadingCategories: true,
      })
    );

    renderCatalogue({ initialSearch: 'mysql' });

    expect(shownCardIds()).toEqual(['epr:mysql']);
  });

  it('sorts the integrations', () => {
    renderCatalogue();

    fireEvent.click(screen.getByTestId('browseIntegrations.searchBar.sortBtn'));
    fireEvent.click(screen.getByTestId('browseIntegrations.searchBar.sortByZAOption'));

    expect(screen.getByTestId('browseIntegrations.searchBar.sortBtn')).toHaveTextContent(
      'Sort: Z-A'
    );
    expect(shownCardIds()).toEqual(['collection:nginx', 'epr:mysql', 'epr:aws-cloudtrail']);
  });

  it('filters by ingestion method', () => {
    mockUseAvailablePackages.mockReturnValue(
      availablePackages({
        allCards: [{ ...awsCloudtrail, supportsAgentless: true }, mysql, nginxCollection],
      })
    );
    renderCatalogue();

    expect(screen.getByTestId('browseIntegrations.searchBar.setupMethodBtn')).toHaveTextContent(
      'How to collect'
    );
    fireEvent.click(screen.getByTestId('browseIntegrations.searchBar.setupMethodBtn'));
    expect(
      screen.getByTestId('browseIntegrations.searchBar.setupMethodElasticAgentOption')
    ).toHaveTextContent('Agent');
    fireEvent.click(screen.getByTestId('browseIntegrations.searchBar.setupMethodAgentlessOption'));

    expect(shownCardIds()).toEqual(['epr:aws-cloudtrail']);
  });

  it.each([
    ['agentless is not available', false, undefined],
    ['the host allows one deployment mode', true, ['default' as const]],
  ])(
    'hides the ingestion method filter when %s',
    (_, isAgentlessEnabled, allowedDeploymentModes) => {
      mockUseAgentless.mockReturnValue({ isAgentlessEnabled });

      renderCatalogue({ allowedDeploymentModes });

      expect(
        screen.queryByTestId('browseIntegrations.searchBar.setupMethodBtn')
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('browseIntegrations.searchBar.sortBtn')).toBeInTheDocument();
    }
  );

  it('shows a loading state', () => {
    mockUseAvailablePackages.mockReturnValue(
      availablePackages({ allCards: [], isLoading: true, isLoadingAllPackages: true })
    );

    renderCatalogue();

    expect(screen.getByTestId('gridLoading')).toBeInTheDocument();
  });

  it('shows an empty state when nothing matches', () => {
    renderCatalogue({ initialSearch: 'nothing-matches' });

    expect(screen.getByTestId('fleetCatalogueEmpty')).toBeInTheDocument();
  });

  it('shows an error when the packages cannot be loaded', () => {
    mockUseAvailablePackages.mockReturnValue(
      availablePackages({ allCards: [], eprPackageLoadingError: { statusCode: 502 } })
    );

    renderCatalogue();

    expect(screen.getByTestId('noEprCallout')).toHaveTextContent('502');
    expect(screen.queryByTestId('fleetCatalogueGrid')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fleetCatalogueSearch')).not.toBeInTheDocument();
  });

  it('shows an error above the integrations when the categories cannot be loaded', () => {
    mockUseAvailablePackages.mockReturnValue(
      availablePackages({
        allCategories: [allCategories[0]],
        eprCategoryLoadingError: { statusCode: 502 },
      })
    );

    renderCatalogue();

    expect(screen.getByTestId('noEprCallout')).toHaveTextContent('502');
    expect(shownCardIds()).toEqual(['epr:aws-cloudtrail', 'epr:mysql', 'collection:nginx']);
  });
});

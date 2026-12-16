/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';

import type { IntegrationCardItem } from '../home';

import { Catalogue } from './catalogue';

const mockUseAvailablePackages = jest.fn();
const mockUseGetSettingsQuery = jest.fn();
const mockUseAuthz = jest.fn();
const mockUseLocalSearch = jest.fn();

jest.mock('../../components/no_epr_callout', () => ({
  NoEprCallout: ({ statusCode }: { statusCode?: number }) => (
    <div data-test-subj="noEprCallout">{statusCode}</div>
  ),
}));

jest.mock('../home/hooks/use_available_packages', () => ({
  useAvailablePackages: (params: unknown) => mockUseAvailablePackages(params),
}));

jest.mock('../../../../hooks', () => {
  const { hasSearchWords, useLocalSearch } = jest.requireActual(
    '../../../../hooks/use_local_search'
  );
  return {
    hasSearchWords,
    useAuthz: () => mockUseAuthz(),
    useGetSettingsQuery: (options: unknown) => mockUseGetSettingsQuery(options),
    useLocalSearch: (packageList: unknown[], isInitialLoading: boolean) => {
      mockUseLocalSearch(packageList);
      return useLocalSearch(packageList, isInitialLoading);
    },
  };
});

const card = (overrides: Partial<IntegrationCardItem>): IntegrationCardItem => ({
  id: 'epr:nginx',
  name: 'nginx',
  title: 'Nginx',
  description: 'Collect logs and metrics from Nginx',
  version: '1.2.0',
  integration: '',
  categories: ['web'],
  icons: [{ type: 'eui', src: 'logoNginx' }],
  url: '/app/integrations/detail/nginx-1.2.0',
  ...overrides,
});

const cards = [
  card({}),
  card({
    id: 'epr:aws-cloudtrail',
    name: 'aws',
    title: 'AWS CloudTrail',
    description: 'Collect CloudTrail logs',
    version: '3.0.0',
    integration: 'cloudtrail',
    categories: ['aws', 'security'],
  }),
  card({
    id: 'epr:mysql',
    name: 'mysql',
    title: 'MySQL',
    description: 'Collect MySQL metrics',
    categories: ['datastore'],
  }),
];

describe('Catalogue', () => {
  const onSelect = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAuthz.mockReturnValue({ fleet: { readSettings: true } });
    mockUseGetSettingsQuery.mockReturnValue({ data: undefined, isFetched: true });
    mockUseAvailablePackages.mockReturnValue({
      filteredCards: cards,
      isLoadingAllPackages: false,
      eprPackageLoadingError: null,
    });
  });

  const renderCatalogue = (props: Partial<React.ComponentProps<typeof Catalogue>> = {}) =>
    render(
      <I18nProvider>
        <Catalogue onSelect={onSelect} {...props} />
      </I18nProvider>
    );

  const shownCardIds = () =>
    screen
      .queryAllByTestId(/^fleetCatalogueCard-/)
      .map((element) => element.getAttribute('data-test-subj')?.replace('fleetCatalogueCard-', ''));

  it('shows every card without presets and asks only for packages, without the onboarding tile', () => {
    renderCatalogue();

    expect(shownCardIds()).toEqual(['nginx', 'aws-cloudtrail', 'mysql']);
    expect(mockUseAvailablePackages).toHaveBeenCalledWith({
      prereleaseIntegrationsEnabled: false,
      enableCollectionGrouping: false,
      includeCustomIntegrations: false,
      enableOnboardingOverride: false,
      includeCategories: false,
      allowedDeploymentModes: undefined,
    });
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
    expect(shownCardIds()).toEqual(['nginx', 'aws-cloudtrail', 'mysql']);
  });

  it('hides deprecated integrations and content packs', () => {
    mockUseAvailablePackages.mockReturnValue({
      filteredCards: [
        ...cards,
        card({ id: 'epr:old', name: 'old', isDeprecated: true }),
        card({ id: 'epr:dashboards', name: 'dashboards', type: 'content' }),
      ],
      isLoadingAllPackages: false,
      eprPackageLoadingError: null,
    });

    renderCatalogue();

    expect(shownCardIds()).toEqual(['nginx', 'aws-cloudtrail', 'mysql']);
  });

  it('starts with the initial search and filters as the user types', () => {
    renderCatalogue({ initialSearch: 'cloudtrail' });

    expect(screen.getByTestId('fleetCatalogueSearch')).toHaveValue('cloudtrail');
    expect(shownCardIds()).toEqual(['aws-cloudtrail']);

    fireEvent.change(screen.getByTestId('fleetCatalogueSearch'), { target: { value: 'mysql' } });
    expect(shownCardIds()).toEqual(['mysql']);

    fireEvent.change(screen.getByTestId('fleetCatalogueSearch'), { target: { value: '' } });
    expect(shownCardIds()).toEqual(['nginx', 'aws-cloudtrail', 'mysql']);
  });

  it('shows every card when the search has no words to match', () => {
    renderCatalogue({ initialSearch: '!!' });

    expect(shownCardIds()).toEqual(['nginx', 'aws-cloudtrail', 'mysql']);
  });

  it('restricts cards to the preset category', () => {
    renderCatalogue({ presetFilters: { categories: ['datastore'] } });

    expect(shownCardIds()).toEqual(['mysql']);
  });

  it('shows only cards in every preset category, as the browse page does', () => {
    renderCatalogue({ presetFilters: { categories: ['aws', 'security'] } });

    expect(shownCardIds()).toEqual(['aws-cloudtrail']);
  });

  it('shows no cards when none is in every preset category', () => {
    renderCatalogue({ presetFilters: { categories: ['security', 'datastore'] } });

    expect(shownCardIds()).toEqual([]);
    expect(screen.getByTestId('fleetCatalogueEmpty')).toBeInTheDocument();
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

    fireEvent.click(screen.getByText('Nginx'));
    expect(onSelect).toHaveBeenLastCalledWith({ pkgName: 'nginx', pkgVersion: '1.2.0' });
  });

  it('shows a loading state', () => {
    mockUseAvailablePackages.mockReturnValue({
      filteredCards: [],
      isLoadingAllPackages: true,
      eprPackageLoadingError: null,
    });

    renderCatalogue();

    expect(screen.getByTestId('fleetCatalogueLoading')).toBeInTheDocument();
  });

  it('shows an empty state when nothing matches', () => {
    renderCatalogue({ initialSearch: 'nothing-matches' });

    expect(screen.getByTestId('fleetCatalogueEmpty')).toBeInTheDocument();
  });

  it('shows an error when the packages cannot be loaded', () => {
    mockUseAvailablePackages.mockReturnValue({
      filteredCards: [],
      isLoadingAllPackages: false,
      eprPackageLoadingError: { statusCode: 502 },
    });

    renderCatalogue();

    expect(screen.getByTestId('noEprCallout')).toHaveTextContent('502');
    expect(screen.queryByTestId('fleetCatalogueGrid')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fleetCatalogueSearch')).not.toBeInTheDocument();
  });
});

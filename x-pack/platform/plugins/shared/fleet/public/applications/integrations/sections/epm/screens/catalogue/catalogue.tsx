/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiEmptyPrompt,
  EuiFieldSearch,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSkeletonText,
  useEuiTheme,
  useGeneratedHtmlId,
  useIsWithinMaxBreakpoint,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

import { hasSearchWords, useAuthz, useGetSettingsQuery } from '../../../../hooks';
import { NoEprCallout } from '../../components/no_epr_callout';
import { GridColumn } from '../../components/package_list_grid/grid';
import { CategoryFacets } from '../browse_integrations/components/side_bar';
import {
  SetupMethodFilter,
  SortFilter,
} from '../browse_integrations/components/search_and_filters_bar';
import type { SetupMethodFilterLabels } from '../browse_integrations/components/search_and_filters_bar';
import type {
  BrowseIntegrationSortType,
  SetupMethodFilterType,
} from '../browse_integrations/types';
import {
  applyCardFilter,
  useFilteredIntegrationCards,
} from '../browse_integrations/hooks/use_filtered_integration_cards';
import { useAvailablePackages } from '../home/hooks/use_available_packages';
import type { CategoryFacet } from '../home/category_facets';
import type { AddIntegrationModalProps } from '../../../../add_integration_modal/types';
import type { IntegrationDeploymentMode } from '../../../../../../../common/services/agentless_policy_helper';

import { CollectionVariants } from './collection_variants';
import { toSelection } from './to_selection';

// Labels from the catalogue design; the browse page keeps its own until it moves to the design.
const renderSortButtonLabel = (sortOption: string): React.ReactNode => (
  <FormattedMessage
    id="xpack.fleet.addIntegrationModal.catalogue.sortButtonLabel"
    defaultMessage="Sort: {sortOption}"
    values={{ sortOption }}
  />
);

const SETUP_METHOD_FILTER_LABELS: SetupMethodFilterLabels = {
  button: (
    <FormattedMessage
      id="xpack.fleet.addIntegrationModal.catalogue.howToCollectLabel"
      defaultMessage="How to collect"
    />
  ),
  popoverAriaLabel: i18n.translate(
    'xpack.fleet.addIntegrationModal.catalogue.howToCollectPopoverAriaLabel',
    { defaultMessage: 'How to collect options' }
  ),
  agentless: i18n.translate('xpack.fleet.addIntegrationModal.catalogue.howToCollectAgentless', {
    defaultMessage: 'Agentless',
  }),
  elasticAgent: i18n.translate('xpack.fleet.addIntegrationModal.catalogue.howToCollectAgent', {
    defaultMessage: 'Agent',
  }),
};

const isDeploymentMode = (value: string): value is IntegrationDeploymentMode =>
  value === 'default' || value === 'agentless';

const parseStrings = (json: string): string[] => {
  const parsed: unknown = JSON.parse(json);
  return Array.isArray(parsed)
    ? parsed.filter((value): value is string => typeof value === 'string')
    : [];
};

/**
 * Hosts often pass arrays inline, so a new one on every render: return the same array until its
 * values change, so the cards and the search index aren't rebuilt on each host render. The array
 * is rebuilt from its key, rather than memoising `values` itself, to satisfy
 * `react-hooks/exhaustive-deps`.
 */
const useStableStrings = (values: readonly string[] | undefined): string[] | undefined => {
  const key = values === undefined ? undefined : JSON.stringify(values);
  return useMemo(() => (key === undefined ? undefined : parseStrings(key)), [key]);
};

export type CatalogueProps = Pick<
  AddIntegrationModalProps,
  'initialSearch' | 'presetFilters' | 'allowedDeploymentModes' | 'onSelect'
>;

/**
 * The integrations a host can add, for the Add integration modal: a search, a category column and
 * a grid of tiles, as on the Integrations browse page. Clicking a tile reports the selection to
 * the host instead of navigating; a collection tile lists its variants first. The filter state
 * stays in the component, so the host URL is untouched.
 *
 * Waits for Fleet settings first, as the Integrations app does, so packages are fetched once with
 * the right prerelease setting.
 */
export const Catalogue: React.FC<CatalogueProps> = (props) => {
  const authz = useAuthz();
  const isAuthorizedToFetchSettings = authz.fleet.readSettings;
  const { data: settings, isFetched: isSettingsFetched } = useGetSettingsQuery({
    enabled: isAuthorizedToFetchSettings,
  });

  if (isAuthorizedToFetchSettings && !isSettingsFetched) {
    return <EuiSkeletonText lines={6} data-test-subj="fleetCatalogueLoading" />;
  }

  return (
    <CatalogueContent
      {...props}
      prereleaseIntegrationsEnabled={settings?.item.prerelease_integrations_enabled ?? false}
    />
  );
};

const CatalogueContent: React.FC<CatalogueProps & { prereleaseIntegrationsEnabled: boolean }> = ({
  initialSearch = '',
  presetFilters,
  allowedDeploymentModes,
  onSelect,
  prereleaseIntegrationsEnabled,
}) => {
  const { euiTheme } = useEuiTheme();
  const [searchTerm, setSearchTerm] = useState(initialSearch);
  const [selectedCategory, setSelectedCategory] = useState('');
  const [sort, setSort] = useState<BrowseIntegrationSortType>();
  const [setupMethods, setSetupMethods] = useState<SetupMethodFilterType[]>([]);
  const [openCollectionId, setOpenCollectionId] = useState<string>();
  // The grid is virtualised against its scroll container, so it renders once that is mounted.
  const [gridScrollElement, setGridScrollElement] = useState<HTMLDivElement | null>(null);
  const gridScrollElementId = useGeneratedHtmlId({ prefix: 'fleetCatalogueGrid' });
  const isWithinMediumBreakpoint = useIsWithinMaxBreakpoint('m');
  const isWithinLargeBreakpoint = useIsWithinMaxBreakpoint('l');
  const columnCount = isWithinMediumBreakpoint ? 1 : isWithinLargeBreakpoint ? 2 : 3;

  const stableModes = useStableStrings(allowedDeploymentModes);
  const stableAllowedDeploymentModes = useMemo(
    () => stableModes?.filter(isDeploymentMode),
    [stableModes]
  );
  const presetCategories = useStableStrings(presetFilters?.categories);

  const {
    allCards,
    allCategories,
    isLoadingAllPackages,
    isLoadingCategories,
    eprPackageLoadingError,
    eprCategoryLoadingError,
  } = useAvailablePackages({
    prereleaseIntegrationsEnabled,
    enableCollectionGrouping: true,
    includeCustomIntegrations: false,
    enableOnboardingOverride: false,
    allowedDeploymentModes: stableAllowedDeploymentModes,
  });

  // Preset categories restrict the catalogue before any filter, so the category counts and the
  // collection variants only cover the integrations the host allows.
  const presetCards = useMemo(
    () =>
      presetCategories && presetCategories.length > 0
        ? applyCardFilter(allCards, ({ categories }) =>
            categories.some((category) => presetCategories.includes(category))
          )
        : allCards,
    [allCards, presetCategories]
  );

  const filters = useMemo(
    () => ({
      q: hasSearchWords(searchTerm) ? searchTerm : undefined,
      sort,
      setupMethod: setupMethods.length > 0 ? setupMethods : undefined,
    }),
    [searchTerm, sort, setupMethods]
  );
  // A host that allows one deployment mode has already chosen how to collect.
  const showSetupMethodFilter = stableAllowedDeploymentModes?.length !== 1;
  const selectedCategories = useMemo(
    () => (selectedCategory ? [selectedCategory] : []),
    [selectedCategory]
  );
  // Deprecated integrations and content packs stay hidden, as on the browse page by default.
  // The search index waits for the packages only, as the grid does, not for the categories.
  const { filteredCards, mainCategories } = useFilteredIntegrationCards({
    allCards: presetCards,
    allCategories,
    isLoading: isLoadingAllPackages,
    filters,
    categories: selectedCategories,
  });

  // Categories without integrations are hidden, so a preset restriction leaves no empty facets.
  // The selected category stays, so the user sees what the grid is filtered by.
  const categoryFacets = useMemo(
    () =>
      mainCategories.filter(({ id, count }) => id === '' || id === selectedCategory || count > 0),
    [mainCategories, selectedCategory]
  );

  const cards = useMemo(
    () =>
      filteredCards.map((card) => ({
        ...card,
        onCardClick: card.isCollectionCard
          ? () => setOpenCollectionId(card.id)
          : () => onSelect(toSelection(card)),
      })),
    [filteredCards, onSelect]
  );

  const openCollection = openCollectionId
    ? filteredCards.find(({ id, isCollectionCard }) => isCollectionCard && id === openCollectionId)
    : undefined;

  const onCategoryChange = useCallback(({ id }: CategoryFacet) => setSelectedCategory(id), []);
  const onCloseCollection = useCallback(() => setOpenCollectionId(undefined), []);

  if (eprPackageLoadingError) {
    return <NoEprCallout statusCode={eprPackageLoadingError.statusCode} />;
  }

  if (openCollection) {
    return (
      <CollectionVariants
        collection={openCollection}
        onBack={onCloseCollection}
        onSelect={onSelect}
      />
    );
  }

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="m"
      responsive={false}
      css={css`
        height: 100%;
      `}
    >
      {eprCategoryLoadingError && (
        <EuiFlexItem grow={false}>
          <NoEprCallout statusCode={eprCategoryLoadingError.statusCode} />
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <EuiFlexGroup gutterSize="s" alignItems="center" wrap responsive={false}>
          <EuiFlexItem
            css={css`
              min-width: ${euiTheme.base * 15}px;
            `}
          >
            <EuiFieldSearch
              compressed
              fullWidth
              autoFocus
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder={i18n.translate(
                'xpack.fleet.addIntegrationModal.catalogue.searchPlaceholder',
                { defaultMessage: 'Search for integrations' }
              )}
              aria-label={i18n.translate(
                'xpack.fleet.addIntegrationModal.catalogue.searchAriaLabel',
                {
                  defaultMessage: 'Search for integrations',
                }
              )}
              data-test-subj="fleetCatalogueSearch"
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFilterGroup compressed>
              <SortFilter
                sort={sort}
                onChange={setSort}
                renderButtonLabel={renderSortButtonLabel}
              />
              {showSetupMethodFilter && (
                <SetupMethodFilter
                  selectedMethods={setupMethods}
                  onChange={setSetupMethods}
                  labels={SETUP_METHOD_FILTER_LABELS}
                />
              )}
            </EuiFilterGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlexItem>
      <EuiFlexItem
        css={css`
          min-height: 0;
        `}
      >
        {/* On narrow screens the categories go above the grid, so the cards keep the width. */}
        <EuiFlexGroup
          direction={isWithinMediumBreakpoint ? 'column' : 'row'}
          gutterSize={isWithinMediumBreakpoint ? 'm' : 'l'}
          responsive={false}
          css={css`
            height: 100%;
          `}
        >
          <EuiFlexItem
            grow={false}
            css={
              isWithinMediumBreakpoint
                ? css`
                    max-height: ${euiTheme.base * 10}px;
                    overflow-y: auto;
                  `
                : css`
                    width: ${euiTheme.base * 14}px;
                    overflow-y: auto;
                  `
            }
            data-test-subj="fleetCatalogueCategories"
          >
            <CategoryFacets
              isLoading={isLoadingCategories}
              categories={categoryFacets}
              selectedCategories={selectedCategories}
              onCategoryChange={onCategoryChange}
            />
          </EuiFlexItem>
          <div
            id={gridScrollElementId}
            ref={setGridScrollElement}
            css={css`
              flex: 1;
              min-width: 0;
              min-height: 0;
              overflow-y: auto;
            `}
          >
            {!gridScrollElement ? null : !isLoadingAllPackages && cards.length === 0 ? (
              <EuiEmptyPrompt
                iconType="magnify"
                titleSize="xs"
                title={
                  <h3>
                    <FormattedMessage
                      id="xpack.fleet.addIntegrationModal.catalogue.emptyTitle"
                      defaultMessage="No integrations found"
                    />
                  </h3>
                }
                data-test-subj="fleetCatalogueEmpty"
              />
            ) : (
              <GridColumn
                list={cards}
                isLoading={isLoadingAllPackages}
                columnCount={columnCount}
                gutterSize="s"
                scrollElementId={gridScrollElementId}
              />
            )}
          </div>
        </EuiFlexGroup>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import type { estypes } from '@elastic/elasticsearch';
import {
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPagination,
  EuiSpacer,
  EuiText,
  useResizeObserver,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  audienceMapQuery,
  audienceMapSummariesQuery,
} from '../../../../../common/audience_map_esql';
import { CORE_WEB_VITAL } from '../../../../../common/core_web_vitals';
import type { CoreWebVital } from '../../../../../common/core_web_vitals';
import type { Breakdowns } from '../../../../../common/types/usage';
import { APPLICATION_OVERVIEW_EBT_ELEMENTS } from '../../../../ebt_constants';
import type { SessionsListUrlQuery } from '../../../../utils/sessions_list_query';
import { DataPanel } from '../../../../components/data_panel';
import { LoadErrorPrompt } from '../../../../components/load_error_prompt';
import { useEnvironment } from '../../../../hooks/use_environment';
import { useIndices } from '../../../../hooks/use_indices';
import { useProjectRouting } from '../../../../hooks/use_project_routing';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { useOverviewFilters } from '../../../../hooks/use_overview_filters';
import { useOverviewKuery } from '../../../../hooks/use_overview_search';
import { usePersistedChoice } from '../../../../hooks/use_persisted_choice';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { countryName } from '../../../../utils/country_name';
import { VITAL_LABELS } from '../../../../utils/web_vitals';
import { audienceMapAttributes, audienceMapConfig } from '../utils/audience_map_lens';
import { Breakdown, breakdownItems, type BreakdownFilterName } from './breakdown_list';
import { FILTER_LABELS } from './overview_filter_labels';
import { usePageFilterScope } from '../../../../hooks/use_page_filter_scope';
import { VITALS_URL_TEXT_NOTE, scopeNoteOf } from '../../../../utils/page_filter_notes';

const VITAL_STORAGE_KEY = 'xpack.digitalExperience.overview.audienceMapVital';
const VIEW_STORAGE_KEY = 'xpack.digitalExperience.overview.audienceMapView';

const VIEWS = ['map', 'list'] as const;
type AudienceView = (typeof VIEWS)[number];

/** The vitals the map can shade by: those that point at a delivery or code problem of a region. */
const MAP_VITALS = [CORE_WEB_VITAL.lcp, CORE_WEB_VITAL.inp] as const;

const TITLE = i18n.translate('xpack.digitalExperience.overview.audienceMap.title', {
  defaultMessage: 'Experience by country',
});

const MAP_SUBTITLE = i18n.translate('xpack.digitalExperience.overview.audienceMap.subtitle', {
  defaultMessage:
    'The 75th percentile of the vital in each country. A country that is slower than the rest points at CDN, region or device choices.',
});

const LIST_SUBTITLE = i18n.translate('xpack.digitalExperience.overview.audienceMap.listSubtitle', {
  defaultMessage:
    'Share of the page loads. Select a country to filter the Overview by it; the arrow opens its sessions.',
});

const SIDE_BY_SIDE_SUBTITLE = i18n.translate(
  'xpack.digitalExperience.overview.audienceMap.sideBySideSubtitle',
  {
    defaultMessage:
      'The 75th percentile of the vital in each country, next to their share of the page loads. Select a country to filter the Overview by it; the arrow opens its sessions.',
  }
);

const LIST_EMPTY_MESSAGE = i18n.translate(
  'xpack.digitalExperience.overview.audienceMap.listEmpty',
  {
    defaultMessage:
      'No page loads with a country in this time range. The country comes from GeoIP enrichment of the client IP at ingest, in the collector or an Elasticsearch ingest pipeline.',
  }
);

const VIEW_LEGEND = i18n.translate('xpack.digitalExperience.overview.audienceMap.viewLegend', {
  defaultMessage: 'Show the countries as',
});

const VIEW_OPTIONS = [
  {
    id: 'map',
    label: i18n.translate('xpack.digitalExperience.overview.audienceMap.mapView', {
      defaultMessage: 'Map',
    }),
    'data-test-subj': 'digitalExperienceOverviewAudienceMapView-map',
  },
  {
    id: 'list',
    label: i18n.translate('xpack.digitalExperience.overview.audienceMap.listView', {
      defaultMessage: 'List',
    }),
    'data-test-subj': 'digitalExperienceOverviewAudienceMapView-list',
  },
];

const EMPTY_MESSAGE = i18n.translate('xpack.digitalExperience.overview.audienceMap.empty', {
  defaultMessage:
    'No country data in this time range. The country comes from GeoIP enrichment of the client IP at ingest, in the collector or an Elasticsearch ingest pipeline, so proxies in front of it must forward the client IP.',
});

const VITAL_LEGEND = i18n.translate('xpack.digitalExperience.overview.audienceMap.vitalLegend', {
  defaultMessage: 'Web vital',
});

const chartTitle = (vital: CoreWebVital) =>
  i18n.translate('xpack.digitalExperience.overview.audienceMap.chartTitle', {
    defaultMessage: '{vital} (p75) by country',
    values: { vital: VITAL_LABELS[vital] },
  });

const VITAL_OPTIONS = MAP_VITALS.map((vital) => ({
  id: vital,
  label: VITAL_LABELS[vital],
  'data-test-subj': `digitalExperienceOverviewAudienceMap-${vital}`,
}));

const MAP_HEIGHT = 400;

/** The panel's width, in pixels, from which the map and the list sit side by side. */
const SIDE_BY_SIDE_MIN_WIDTH = 1000;

/** The countries of a page of the list: two columns of ten. */
const COUNTRIES_PER_PAGE = 20;

/** The countries of a page of the list beside the map: one column, about as tall as the map. */
const SIDE_BY_SIDE_COUNTRIES_PER_PAGE = 10;

const LIST_ERROR_TITLE = i18n.translate('xpack.digitalExperience.overview.audienceMap.listError', {
  defaultMessage: "Couldn't load the countries",
});

const PAGINATION_LABEL = i18n.translate(
  'xpack.digitalExperience.overview.audienceMap.paginationLabel',
  { defaultMessage: 'Countries pagination' }
);

type GeoLevel = 'region' | 'city';

const BACK_TO_COUNTRIES_LABEL = i18n.translate(
  'xpack.digitalExperience.overview.audienceMap.backToCountries',
  { defaultMessage: 'All countries' }
);

const GEO_LEVEL_LEGEND = i18n.translate(
  'xpack.digitalExperience.overview.audienceMap.geoLevelLegend',
  { defaultMessage: 'Sub-country breakdown' }
);

const GEO_LEVEL_OPTIONS: Array<{ id: GeoLevel; label: string; 'data-test-subj': string }> = [
  {
    id: 'region',
    label: i18n.translate('xpack.digitalExperience.overview.audienceMap.regionsOption', {
      defaultMessage: 'Regions',
    }),
    'data-test-subj': 'digitalExperienceOverviewGeoLevel-region',
  },
  {
    id: 'city',
    label: i18n.translate('xpack.digitalExperience.overview.audienceMap.citiesOption', {
      defaultMessage: 'Cities',
    }),
    'data-test-subj': 'digitalExperienceOverviewGeoLevel-city',
  },
];

const regionsInCountryLabel = (country: string) =>
  i18n.translate('xpack.digitalExperience.overview.audienceMap.regionsInCountry', {
    defaultMessage: 'Regions in {country}',
    values: { country },
  });

const citiesInCountryLabel = (country: string) =>
  i18n.translate('xpack.digitalExperience.overview.audienceMap.citiesInCountry', {
    defaultMessage: 'Cities in {country}',
    values: { country },
  });

/** What the list shows for each level of a country's drill-down. */
const GEO_LEVEL_VIEW: Record<GeoLevel, { label: (country: string) => string; testSubj: string }> = {
  region: {
    label: regionsInCountryLabel,
    testSubj: 'digitalExperienceOverviewRegions',
  },
  city: {
    label: citiesInCountryLabel,
    testSubj: 'digitalExperienceOverviewCities',
  },
};

/**
 * The name of a region or city without the country the list is already in: they come with it
 * ("Bavaria, DE") so that same-named places of other countries don't merge.
 */
const withoutCountry = (name: string, countryCode: string): string => {
  const suffix = `, ${countryCode}`;
  return name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
};

/**
 * The countries of the application, as a map of one web vital's p75 or as a list of their page
 * loads. The map is a Lens region map: it reads the Overview's application, environment, filters,
 * KQL query and range, and has Lens's actions (Inspect, Open in Discover, Add to dashboard). The
 * list takes a country as a filter, opens its sessions, and drills down to regions/cities when a
 * single country is selected and GeoIP provides them.
 */
export function AudienceMapPanel({
  serviceName,
  hasCountryData,
  countries,
  regions = [],
  cities = [],
  totalPageLoads,
  isUsageLoading,
  usageError,
  onRetryUsage,
  sessionsHref,
  onSelectFilter,
  lastReloadRequestTime,
  summariesQuery,
}: {
  serviceName: string;
  /**
   * The session summaries the usage's breakdowns read, which the map reads too, so that both
   * count the same sessions; `null` when they come from the events, as the map then does.
   */
  summariesQuery: estypes.QueryDslQueryContainer | null;
  /** The page loads per country, for the list. */
  countries: Breakdowns['countries'];
  /** The page loads per region when GeoIP includes region names/codes. */
  regions?: Breakdowns['regions'];
  /** The page loads per city when GeoIP includes city names. */
  cities?: Breakdowns['cities'];
  /** The denominator of each country's share. */
  totalPageLoads: number;
  isUsageLoading: boolean;
  /** Why the usage, which the list reads, did not load: the list says so instead of listing none. */
  usageError?: Error;
  onRetryUsage: () => void;
  /** The sessions of the application, narrowed by the given filters. */
  sessionsHref: (query: SessionsListUrlQuery) => string;
  /** Includes the country in the filter, or removes it when it is included already. */
  onSelectFilter: (filter: BreakdownFilterName, value: string) => void;
  /**
   * Whether any web vital of the Overview has a country: `undefined` while that is not known, when
   * the map is drawn anyway; `false` replaces it with an explanation of where the country comes from.
   */
  hasCountryData?: boolean;
  /** When the Overview's Refresh was last clicked, as the map's range doesn't change for a relative one. */
  lastReloadRequestTime?: number;
}) {
  const scopeNote = scopeNoteOf(usePageFilterScope(), { urlText: VITALS_URL_TEXT_NOTE });
  const { lens } = useKibanaServices();
  const projectRouting = useProjectRouting();
  const { indices, isLoading: isIndicesLoading } = useIndices();
  const { environment } = useEnvironment();
  const { filters } = useOverviewFilters();
  const { kuery } = useOverviewKuery();
  const {
    timeRange: { rangeFrom, rangeTo },
  } = useTimeRange();
  const [vital, setVital] = usePersistedChoice<CoreWebVital>(
    VITAL_STORAGE_KEY,
    MAP_VITALS,
    CORE_WEB_VITAL.lcp
  );
  const [view, setView] = usePersistedChoice<AudienceView>(VIEW_STORAGE_KEY, VIEWS, 'map');
  const [listPage, setListPage] = useState(0);
  const [geoLevel, setGeoLevel] = useState<GeoLevel>('region');

  const attributes = useMemo(
    () =>
      audienceMapAttributes(
        audienceMapConfig({
          vital,
          title: chartTitle(vital),
          ...(summariesQuery
            ? { query: audienceMapSummariesQuery(vital, indices), scope: summariesQuery }
            : {
                query: audienceMapQuery(vital, { serviceName, environment, filters, indices }),
              }),
        })
      ),
    [vital, serviceName, environment, filters, summariesQuery, indices]
  );
  const query = useMemo(() => ({ language: 'kuery', query: kuery ?? '' }), [kuery]);
  const timeRange = useMemo(() => ({ from: rangeFrom, to: rangeTo }), [rangeFrom, rangeTo]);

  // Without Lens there is no map, and the list is all there is.
  const EmbeddableComponent = lens?.EmbeddableComponent;
  // Where the panel is wide enough the map and the list sit side by side, and there is nothing to pick.
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const { width } = useResizeObserver(container);
  const isSideBySide = EmbeddableComponent !== undefined && width >= SIDE_BY_SIDE_MIN_WIDTH;
  const isMap = EmbeddableComponent !== undefined && (isSideBySide || view === 'map');
  // The map draws the vitals, which can have a country when the page loads have none, and the list
  // the page loads: each says so for itself.
  const hasMapData = hasCountryData !== false;
  const includedCountries = (filters.country ?? []).filter(({ exclude }) => !exclude);
  const selectedCountry = includedCountries.length === 1 ? includedCountries[0].value : null;
  const hasRegions = regions.length > 0;
  const hasCities = cities.length > 0;
  const isDrilledDown = selectedCountry !== null && (hasRegions || hasCities);
  const activeGeoLevel: GeoLevel =
    geoLevel === 'city' ? (hasCities ? 'city' : 'region') : hasRegions ? 'region' : 'city';
  const activeSubdivisions = activeGeoLevel === 'region' ? regions : cities;
  const listRowCount = isDrilledDown ? activeSubdivisions.length : countries.length;
  const hasNoCountries = !usageError && listRowCount === 0;
  const countriesPerPage = isSideBySide ? SIDE_BY_SIDE_COUNTRIES_PER_PAGE : COUNTRIES_PER_PAGE;
  const pageCount = Math.ceil(listRowCount / countriesPerPage);
  // The page of a list that has since got shorter, e.g. under a filter, is the last one.
  const activePage = Math.min(listPage, Math.max(pageCount - 1, 0));

  const map = EmbeddableComponent && (
    // Mounted anew for another vital or source: the embeddable keeps the title and filters it
    // was mounted with.
    <EmbeddableComponent
      projectRouting={projectRouting}
      key={`${vital}-${summariesQuery ? 'summaries' : 'events'}`}
      id={`digitalExperienceOverviewAudienceMap-${vital}`}
      attributes={attributes}
      timeRange={timeRange}
      lastReloadRequestTime={lastReloadRequestTime}
      query={query}
      viewMode="view"
      withDefaultActions
      noPadding
      style={{ height: MAP_HEIGHT }}
    />
  );

  const selectedCountryName = selectedCountry ? countryName(selectedCountry) : '';
  const pagedSubdivisions = activeSubdivisions
    .slice(activePage * countriesPerPage, (activePage + 1) * countriesPerPage)
    .map(({ name, pageLoads }) => ({
      key: selectedCountry ? withoutCountry(name, selectedCountry) : name,
      value: pageLoads,
    }));

  const list = usageError ? (
    <LoadErrorPrompt
      data-test-subj="digitalExperienceOverviewAudienceMapError"
      retryDataTestSubj="digitalExperienceOverviewAudienceMapRetry"
      retryEbtElement={APPLICATION_OVERVIEW_EBT_ELEMENTS.USAGE_RETRY}
      title={LIST_ERROR_TITLE}
      error={usageError}
      onRetry={onRetryUsage}
      headingLevel="h3"
    />
  ) : (
    <>
      {isDrilledDown && selectedCountry && (
        <>
          <EuiFlexGroup
            gutterSize="s"
            alignItems="center"
            justifyContent="spaceBetween"
            responsive={false}
          >
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                flush="left"
                iconType="chevronSingleLeft"
                onClick={() => {
                  setListPage(0);
                  onSelectFilter('country', selectedCountry);
                }}
                data-test-subj="digitalExperienceOverviewCountriesBack"
              >
                {BACK_TO_COUNTRIES_LABEL}
              </EuiButtonEmpty>
            </EuiFlexItem>
            {hasRegions && hasCities && (
              <EuiFlexItem grow={false}>
                <EuiButtonGroup
                  legend={GEO_LEVEL_LEGEND}
                  options={GEO_LEVEL_OPTIONS}
                  idSelected={activeGeoLevel}
                  onChange={(id) => {
                    setGeoLevel(id === 'city' ? 'city' : 'region');
                    setListPage(0);
                  }}
                  buttonSize="compressed"
                />
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
          <EuiSpacer size="s" />
        </>
      )}
      <Breakdown
        label={
          isDrilledDown
            ? GEO_LEVEL_VIEW[activeGeoLevel].label(selectedCountryName)
            : FILTER_LABELS.country
        }
        items={
          isDrilledDown
            ? pagedSubdivisions
            : breakdownItems(
                { filters, sessionsHref, onSelectFilter },
                countries.slice(activePage * countriesPerPage, (activePage + 1) * countriesPerPage),
                'country',
                APPLICATION_OVERVIEW_EBT_ELEMENTS.COUNTRY_SESSIONS_LINK
              )
        }
        total={totalPageLoads}
        inTwoColumns={!isSideBySide}
        data-test-subj={
          isDrilledDown
            ? GEO_LEVEL_VIEW[activeGeoLevel].testSubj
            : 'digitalExperienceOverviewCountries'
        }
      />
      {pageCount > 1 && (
        <>
          <EuiSpacer size="m" />
          <EuiFlexGroup justifyContent="flexEnd" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiPagination
                aria-label={PAGINATION_LABEL}
                pageCount={pageCount}
                activePage={activePage}
                onPageClick={setListPage}
                data-test-subj="digitalExperienceOverviewCountriesPagination"
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        </>
      )}
    </>
  );

  // Beside the list, a map without countries says so on its own, and so does a list without.
  const sideBySide = (
    <EuiFlexGroup gutterSize="l" alignItems="flexStart" responsive={false}>
      <EuiFlexItem grow={2} css={{ minInlineSize: 0 }}>
        {hasMapData ? (
          map
        ) : (
          <EuiText
            size="s"
            color="subdued"
            data-test-subj="digitalExperienceOverviewAudienceMapEmpty"
          >
            <p>{EMPTY_MESSAGE}</p>
          </EuiText>
        )}
      </EuiFlexItem>
      <EuiFlexItem grow={1} css={{ minInlineSize: 0 }}>
        {hasNoCountries ? (
          <EuiText
            size="s"
            color="subdued"
            data-test-subj="digitalExperienceOverviewCountriesEmpty"
          >
            <p>{LIST_EMPTY_MESSAGE}</p>
          </EuiText>
        ) : (
          list
        )}
      </EuiFlexItem>
    </EuiFlexGroup>
  );

  const subtitle = isSideBySide ? SIDE_BY_SIDE_SUBTITLE : isMap ? MAP_SUBTITLE : LIST_SUBTITLE;
  // Where nothing has a country, the panel explains where the country comes from, once.
  const isEmpty = isSideBySide
    ? !hasMapData && hasNoCountries
    : isMap
      ? !hasMapData
      : hasNoCountries;

  return (
    <div ref={setContainer}>
      <DataPanel
        title={TITLE}
        scopeNote={scopeNote}
        subtitle={subtitle}
        actions={
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
            {/* Nothing to pick a vital for in the list, or while the map is replaced by the explanation. */}
            {isMap && hasMapData && (
              <EuiFlexItem grow={false}>
                <EuiButtonGroup
                  legend={VITAL_LEGEND}
                  options={VITAL_OPTIONS}
                  idSelected={vital}
                  onChange={setVital}
                  buttonSize="compressed"
                />
              </EuiFlexItem>
            )}
            {EmbeddableComponent && !isSideBySide && (
              <EuiFlexItem grow={false}>
                <EuiButtonGroup
                  legend={VIEW_LEGEND}
                  options={VIEW_OPTIONS}
                  idSelected={view}
                  onChange={setView}
                  buttonSize="compressed"
                />
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        }
        // The map waits for the usage too: it says whether the map reads the summaries or the events.
        // And for the indices, so it never draws this cluster's data before the remote ones arrive.
        isLoading={isUsageLoading || isIndicesLoading}
        isEmpty={isEmpty}
        emptyMessage={isMap ? EMPTY_MESSAGE : LIST_EMPTY_MESSAGE}
        showInstrumentationDocs
        data-test-subj="digitalExperienceOverviewAudienceMap"
      >
        {isSideBySide ? sideBySide : isMap ? map : list}
      </DataPanel>
    </div>
  );
}

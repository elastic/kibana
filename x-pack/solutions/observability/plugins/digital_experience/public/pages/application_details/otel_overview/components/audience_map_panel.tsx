/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiButtonGroup, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { audienceMapQuery } from '../../../../../common/audience_map_esql';
import { CORE_WEB_VITAL } from '../../../../../common/core_web_vitals';
import type { CoreWebVital } from '../../../../../common/core_web_vitals';
import type { Breakdowns } from '../../../../../common/types/usage';
import { APPLICATION_OVERVIEW_EBT_ELEMENTS } from '../../../../ebt_constants';
import type { SessionsListUrlQuery } from '../../../../utils/sessions_list_query';
import { DataPanel } from '../../../../components/data_panel';
import { useEnvironment } from '../../../../hooks/use_environment';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { useOverviewFilters } from '../../../../hooks/use_overview_filters';
import { useOverviewKuery } from '../../../../hooks/use_overview_search';
import { usePersistedChoice } from '../../../../hooks/use_persisted_choice';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { VITAL_LABELS } from '../../../../utils/web_vitals';
import { audienceMapAttributes, audienceMapConfig } from '../utils/audience_map_lens';
import { Breakdown, breakdownItems, type BreakdownFilterName } from './breakdown_list';
import { FILTER_LABELS } from './overview_filter_labels';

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

const LIST_EMPTY_MESSAGE = i18n.translate(
  'xpack.digitalExperience.overview.audienceMap.listEmpty',
  {
    defaultMessage: 'No page loads with a country in this time range.',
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
    'No country data in this time range. The country comes from GeoIP enrichment of the client IP in the collector, so proxies in front of it must forward the client IP.',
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

/**
 * The countries of the application, as a map of one web vital's p75 or as a list of their page
 * loads. The map is a Lens region map: it reads the Overview's application, environment, filters,
 * KQL query and range, and has Lens's actions (Inspect, Open in Discover, Add to dashboard). The
 * list takes a country as a filter, and opens its sessions.
 */
export function AudienceMapPanel({
  serviceName,
  hasCountryData,
  countries,
  totalPageLoads,
  isUsageLoading,
  sessionsHref,
  onSelectFilter,
  lastReloadRequestTime,
}: {
  serviceName: string;
  /** The page loads per country, for the list. */
  countries: Breakdowns['countries'];
  /** The denominator of each country's share. */
  totalPageLoads: number;
  isUsageLoading: boolean;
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
  const { lens } = useKibanaServices();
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

  const attributes = useMemo(
    () =>
      audienceMapAttributes(
        audienceMapConfig({
          vital,
          title: chartTitle(vital),
          query: audienceMapQuery(vital, { serviceName, environment, filters }),
        })
      ),
    [vital, serviceName, environment, filters]
  );
  const query = useMemo(() => ({ language: 'kuery', query: kuery ?? '' }), [kuery]);
  const timeRange = useMemo(() => ({ from: rangeFrom, to: rangeTo }), [rangeFrom, rangeTo]);

  // Without Lens there is no map, and the list is all there is.
  const EmbeddableComponent = lens?.EmbeddableComponent;
  const isMap = EmbeddableComponent !== undefined && view === 'map';
  // The map draws the vitals, which can have a country when the page loads have none, and the list
  // the page loads: each says so for itself.
  const hasMapData = hasCountryData !== false;

  return (
    <DataPanel
      title={TITLE}
      subtitle={isMap ? MAP_SUBTITLE : LIST_SUBTITLE}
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
          {EmbeddableComponent && (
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
      isLoading={!isMap && isUsageLoading}
      isEmpty={isMap ? !hasMapData : countries.length === 0}
      emptyMessage={isMap ? EMPTY_MESSAGE : LIST_EMPTY_MESSAGE}
      showInstrumentationDocs
      data-test-subj="digitalExperienceOverviewAudienceMap"
    >
      {isMap && EmbeddableComponent ? (
        // Mounted anew for another vital: the embeddable keeps the title it was mounted with.
        <EmbeddableComponent
          key={vital}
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
      ) : (
        <Breakdown
          label={FILTER_LABELS.country}
          items={breakdownItems(
            { filters, sessionsHref, onSelectFilter },
            countries,
            'country',
            APPLICATION_OVERVIEW_EBT_ELEMENTS.COUNTRY_SESSIONS_LINK
          )}
          total={totalPageLoads}
          inTwoColumns
          data-test-subj="digitalExperienceOverviewCountries"
        />
      )}
    </DataPanel>
  );
}

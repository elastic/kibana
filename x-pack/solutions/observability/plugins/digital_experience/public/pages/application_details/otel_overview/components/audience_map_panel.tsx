/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiButtonGroup, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { audienceMapQuery } from '../../../../../common/audience_map_esql';
import { CORE_WEB_VITAL } from '../../../../../common/core_web_vitals';
import type { CoreWebVital } from '../../../../../common/core_web_vitals';
import { DataPanel } from '../../../../components/data_panel';
import { useEnvironment } from '../../../../hooks/use_environment';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { useOverviewFilters } from '../../../../hooks/use_overview_filters';
import { useOverviewKuery } from '../../../../hooks/use_overview_search';
import { usePersistedChoice } from '../../../../hooks/use_persisted_choice';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { VITAL_LABELS } from '../../../../utils/web_vitals';
import { audienceMapAttributes, audienceMapConfig } from '../utils/audience_map_lens';

const VITAL_STORAGE_KEY = 'xpack.digitalExperience.overview.audienceMapVital';

/** The vitals the map can shade by: those that point at a delivery or code problem of a region. */
const MAP_VITALS = [CORE_WEB_VITAL.lcp, CORE_WEB_VITAL.inp] as const;

const TITLE = i18n.translate('xpack.digitalExperience.overview.audienceMap.title', {
  defaultMessage: 'Experience by country',
});

const SUBTITLE = i18n.translate('xpack.digitalExperience.overview.audienceMap.subtitle', {
  defaultMessage:
    'The 75th percentile of the vital in each country. A country that is slower than the rest points at CDN, region or device choices.',
});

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

const MAP_HEIGHT = 360;

/**
 * One web vital's p75 per country as a Lens region map: it reads the Overview's application,
 * environment, filters, KQL query and range, and has Lens's actions (Inspect, Open in Discover,
 * Add to dashboard). None where Lens is disabled.
 */
export function AudienceMapPanel({
  serviceName,
  hasCountryData,
  lastReloadRequestTime,
}: {
  serviceName: string;
  /**
   * Whether the Overview's page loads have a country: `undefined` while that is not known, when the
   * map is drawn anyway; `false` replaces it with an explanation of where the country comes from.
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

  if (!lens) {
    return null;
  }
  const { EmbeddableComponent } = lens;

  return (
    <>
      <EuiSpacer size="m" />
      <DataPanel
        title={TITLE}
        subtitle={SUBTITLE}
        // Nothing to pick a vital for while the map is replaced by the explanation.
        actions={
          hasCountryData === false ? undefined : (
            <EuiButtonGroup
              legend={VITAL_LEGEND}
              options={VITAL_OPTIONS}
              idSelected={vital}
              onChange={setVital}
              buttonSize="compressed"
            />
          )
        }
        isLoading={false}
        isEmpty={hasCountryData === false}
        emptyMessage={EMPTY_MESSAGE}
        showInstrumentationDocs
        data-test-subj="digitalExperienceOverviewAudienceMap"
      >
        {/* Mounted anew for another vital: the embeddable keeps the title it was mounted with. */}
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
      </DataPanel>
    </>
  );
}

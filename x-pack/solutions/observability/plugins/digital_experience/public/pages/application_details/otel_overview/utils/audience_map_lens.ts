/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type {
  LensAttributes,
  RegionMapConfig,
  RegionMapConfigESQL,
  RegionMapConfigNoESQL,
} from '@kbn/lens-embeddable-utils';
import { LensConfigBuilder } from '@kbn/lens-embeddable-utils';
import { AUDIENCE_MAP_COLUMNS } from '../../../../../common/audience_map_esql';
import type { CoreWebVital } from '../../../../../common/core_web_vitals';
import { SESSIONS_INDEX_PATTERN } from '../../../../../common/sessions';
import { vitalValueFormat } from './vital_trend_lens';

/** Elastic Maps Service's world countries, which an ISO 3166-1 alpha-2 code identifies. */
const WORLD_COUNTRIES = { boundaries: 'world_countries', join: 'iso2' } as const;

/** A region map that shades each country by the vital's p75 in the query's rows. */
export const audienceMapConfig = ({
  vital,
  title,
  query,
}: {
  vital: CoreWebVital;
  /** The map's title, e.g. "LCP (p75) by country", which Inspect and Open in Discover show too. */
  title: string;
  query: string;
}): RegionMapConfigESQL => ({
  type: 'region_map',
  title,
  data_source: { type: 'esql', query },
  metric: { column: AUDIENCE_MAP_COLUMNS.p75, format: vitalValueFormat(vital) },
  region: { column: AUDIENCE_MAP_COLUMNS.country, ems: WORLD_COUNTRIES },
  sampling: 1,
  ignore_global_filters: false,
});

/** More than every country there is, so that the map leaves none out. */
const ALL_COUNTRIES = 300;

/**
 * A region map that shades each country by the vital's p75 over the session summaries that `query`
 * scopes, as the usage's breakdowns read them: the percentile merges the sessions' histograms of
 * the vital, which ES|QL does only with a cast (9.4). The summaries have no time field, so the
 * query carries the range.
 */
export const audienceMapSummariesConfig = ({
  vital,
  title,
  query,
}: {
  vital: CoreWebVital;
  title: string;
  /** `summariesQuery` of the usage response. */
  query: estypes.QueryDslQueryContainer;
}): RegionMapConfigNoESQL => ({
  type: 'region_map',
  title,
  data_source: { type: 'data_view_spec', index_pattern: SESSIONS_INDEX_PATTERN },
  filters: [{ type: 'dsl', dsl: { query } }],
  metric: {
    operation: 'percentile',
    field: `web_vital_histograms.${vital}`,
    percentile: 75,
    format: vitalValueFormat(vital),
  },
  region: {
    operation: 'terms',
    fields: ['geo.country_iso'],
    limit: ALL_COUNTRIES,
    ems: WORLD_COUNTRIES,
  },
  sampling: 1,
  ignore_global_filters: false,
});

/** The map's Lens attributes, for Lens's embeddable. */
export const audienceMapAttributes = (config: RegionMapConfig): LensAttributes =>
  new LensConfigBuilder().fromAPIFormat(config);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { LensAttributes, RegionMapConfigESQL } from '@kbn/lens-embeddable-utils';
import { LensConfigBuilder } from '@kbn/lens-embeddable-utils';
import { AUDIENCE_MAP_COLUMNS } from '../../../../../common/audience_map_esql';
import type { CoreWebVital } from '../../../../../common/core_web_vitals';
import { vitalValueFormat } from './vital_trend_lens';

/** Elastic Maps Service's world countries, which an ISO 3166-1 alpha-2 code identifies. */
const WORLD_COUNTRIES = { boundaries: 'world_countries', join: 'iso2' } as const;

/** A region map that shades each country by the vital's p75 in the query's rows. */
export const audienceMapConfig = ({
  vital,
  title,
  query,
  scope,
}: {
  vital: CoreWebVital;
  /** The map's title, e.g. "LCP (p75) by country", which Inspect and Open in Discover show too. */
  title: string;
  query: string;
  /** The documents the query reads, as a filter: the usage's `summariesQuery` over the summaries. */
  scope?: estypes.QueryDslQueryContainer;
}): RegionMapConfigESQL => ({
  type: 'region_map',
  title,
  data_source: { type: 'esql', query },
  ...(scope ? { filters: [{ type: 'dsl' as const, dsl: { query: scope } }] } : {}),
  metric: { column: AUDIENCE_MAP_COLUMNS.p75, format: vitalValueFormat(vital) },
  region: { column: AUDIENCE_MAP_COLUMNS.country, ems: WORLD_COUNTRIES },
  sampling: 1,
  ignore_global_filters: false,
});

/** The map's Lens attributes, for Lens's embeddable. */
export const audienceMapAttributes = (config: RegionMapConfigESQL): LensAttributes =>
  new LensConfigBuilder().fromAPIFormat(config);

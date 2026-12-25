/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import type { Literals } from './types';

export const EDITOR_MARKER = 'marker_esql_editor';

export const COORDINATOR_LOOKUP_JOIN_PREFIX = '_coordinator';

// List for suggestions (human-friendly)
export const timeUnitsToSuggest: Literals[] = [
  {
    name: 'y',
    description: i18n.translate('esqlLanguage.esql.definitions.dateDurationDefinition.year', {
      defaultMessage: 'Year (y)',
    }),
  },
  {
    name: 'q',
    description: i18n.translate('esqlLanguage.esql.definitions.dateDurationDefinition.quarter', {
      defaultMessage: 'Quarter (q)',
    }),
  },
  {
    name: 'mo',
    description: i18n.translate('esqlLanguage.esql.definitions.dateDurationDefinition.month', {
      defaultMessage: 'Month (mo)',
    }),
  },
  {
    name: 'w',
    description: i18n.translate('esqlLanguage.esql.definitions.dateDurationDefinition.week', {
      defaultMessage: 'Week (w)',
    }),
  },
  {
    name: 'd',
    description: i18n.translate('esqlLanguage.esql.definitions.dateDurationDefinition.day', {
      defaultMessage: 'Day (d)',
    }),
  },
  {
    name: 'h',
    description: i18n.translate('esqlLanguage.esql.definitions.dateDurationDefinition.hour', {
      defaultMessage: 'Hour (h)',
    }),
  },
  {
    name: 'm',
    description: i18n.translate('esqlLanguage.esql.definitions.dateDurationDefinition.minute', {
      defaultMessage: 'Minute (m)',
    }),
  },
  {
    name: 's',
    description: i18n.translate('esqlLanguage.esql.definitions.dateDurationDefinition.second', {
      defaultMessage: 'Second (s)',
    }),
  },
  {
    name: 'ms',
    description: i18n.translate(
      'esqlLanguage.esql.definitions.dateDurationDefinition.millisecond',
      {
        defaultMessage: 'Millisecond (ms)',
      }
    ),
  },
];

export const FULL_TEXT_SEARCH_FUNCTIONS = [
  'match',
  'match_operator',
  'match_phrase',
  'qstr',
  'kql',
];

export const FULL_TEXT_SEARCH_DEFINITIONS = FULL_TEXT_SEARCH_FUNCTIONS.map((name) =>
  name === 'match_operator' ? ':' : name
);

export const techPreviewLabel = i18n.translate('esqlLanguage.esql.autocomplete.techPreviewLabel', {
  defaultMessage: `Technical Preview`,
});

/**
 * System named param populated with a geotile precision (0-29) derived from the current
 * geospatial map zoom level.
 * Intended for the `precision` argument of `ST_GEOTILE`.
 */
export const GEOTILE_PRECISION_PARAM = '_geotile_precision';

/**
 * System named param populated with an H3 resolution (0-15) derived from the current
 * geospatial map zoom level.
 * Intended for the `precision` argument of `ST_GEOHEX`.
 */
export const GEOHEX_PRECISION_PARAM = '_geohex_precision';

/**
 * System named param populated with a geohash precision (1-12) derived from the current
 * geospatial map zoom level.
 * Intended for the `precision` argument of `ST_GEOHASH`.
 */
export const GEOHASH_PRECISION_PARAM = '_geohash_precision';

export const TIME_SYSTEM_PARAMS = ['?_tstart', '?_tend'];
export const GEOTILE_PRECISION_SYSTEM_PARAM = `?${GEOTILE_PRECISION_PARAM}`;
export const GEOHEX_PRECISION_SYSTEM_PARAM = `?${GEOHEX_PRECISION_PARAM}`;
export const GEOHASH_PRECISION_SYSTEM_PARAM = `?${GEOHASH_PRECISION_PARAM}`;
export const GEO_PRECISION_SYSTEM_PARAMS = [
  GEOTILE_PRECISION_SYSTEM_PARAM,
  GEOHEX_PRECISION_SYSTEM_PARAM,
  GEOHASH_PRECISION_SYSTEM_PARAM,
];

/** Column types that are never suggested. */
export const NOT_SUGGESTED_TYPES = ['unsupported'];

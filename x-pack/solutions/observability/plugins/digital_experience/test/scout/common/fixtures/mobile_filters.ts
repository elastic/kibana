/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MOBILE_FILTER_NAMES,
  mobileFiltersParam,
  type MobileFilterName,
} from '../../../../common/mobile/mobile_filters';

type FilterValues = Partial<Record<MobileFilterName, readonly string[]>>;

/** The mobile routes' `filters` param, and the page's `mobileFilters`: `include`'s values, and not `exclude`'s. */
export const mobileFilters = (include: FilterValues, exclude: FilterValues = {}): string =>
  mobileFiltersParam.encode(
    Object.fromEntries(
      MOBILE_FILTER_NAMES.map((name) => [
        name,
        [
          ...(include[name] ?? []).map((value) => ({ value, exclude: false })),
          ...(exclude[name] ?? []).map((value) => ({ value, exclude: true })),
        ],
      ])
    )
  ) ?? '';

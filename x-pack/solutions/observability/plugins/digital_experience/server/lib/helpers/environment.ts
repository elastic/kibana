/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { MAX_ENVIRONMENT_LENGTH } from '../constants';

// Shared with the browser, which scopes embedded dashboards to the same environments.
export { environmentFilter, environmentNotDefinedFilter } from '../../../common/environment_filter';

/**
 * The environment names, plus the "Not defined" sentinel when some documents have none (whatever
 * the terms aggregations returned); the caller orders them.
 */
export const withNotDefined = (environments: string[], notDefinedCount: number): string[] => {
  const names = environments.filter((name) => name !== ENVIRONMENT_NOT_DEFINED_VALUE);
  return notDefinedCount > 0 ? [...names, ENVIRONMENT_NOT_DEFINED_VALUE] : names;
};

/** Dedupes the environments into "Not defined" first, then the accepted names alphabetically. */
export const sortEnvironments = (environments: Iterable<string>): string[] => {
  const unique = new Set(environments);
  const names = [...unique]
    .filter((name) => name !== ENVIRONMENT_NOT_DEFINED_VALUE)
    .filter((name) => name.length <= MAX_ENVIRONMENT_LENGTH)
    .sort();
  return unique.has(ENVIRONMENT_NOT_DEFINED_VALUE)
    ? [ENVIRONMENT_NOT_DEFINED_VALUE, ...names]
    : names;
};

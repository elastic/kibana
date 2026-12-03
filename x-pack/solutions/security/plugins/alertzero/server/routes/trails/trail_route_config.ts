/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { boundedString, schema } from '@kbn/config-schema';
import type { Type } from '@kbn/config-schema';
import { ApiPrivileges } from '@kbn/core-security-server';
import { ALERTZERO_API_PRIVILEGE_READ } from '../../../common/constants';

// PROPOSALS_API_PRIVILEGE_READ cannot be imported from proposals/server (cross-plugin server
// import is forbidden), so we derive the identical value here. It is load-bearing: the
// ProposalsService reads as asInternalUser, so authz is enforced only at this layer.
const PROPOSALS_API_PRIVILEGE_READ = ApiPrivileges.read('proposals');

/** The trail list reads workflow executions and alerts as the caller; it never reads proposals. */
export const TRAIL_LIST_REQUIRED_PRIVILEGES = [ALERTZERO_API_PRIVILEGE_READ];

/** Every other trail route reads the proposals service, which needs the proposals read privilege. */
export const TRAIL_PROPOSALS_REQUIRED_PRIVILEGES = [
  ALERTZERO_API_PRIVILEGE_READ,
  PROPOSALS_API_PRIVILEGE_READ,
];

/** Execution and alert ids are short; the bound keeps request strings finite. */
export const MAX_TRAIL_ID_LENGTH = 128;

/**
 * `page * perPage` stays within Elasticsearch's 10,000 result window: 200 pages of at most 50
 * rows is exactly 10,000.
 */
export const MAX_TRAIL_PAGE = 200;
export const MAX_TRAIL_PER_PAGE = 50;
export const DEFAULT_TRAIL_PER_PAGE = 20;

const isInteger = (value: number): string | undefined =>
  Number.isInteger(value) ? undefined : 'must be an integer';

// Spelled out rather than built from `TRAIL_RANGES` so the schema's type is the `TrailRange` union.
export const trailRangeSchema = schema.oneOf(
  [schema.literal('24h'), schema.literal('7d'), schema.literal('30d')],
  { defaultValue: '24h' }
);

/**
 * The group of runs to list, a closed set: spelled out like the range so the schema's type is the
 * `TrailRunGroup` union.
 */
export const trailVerdictSchema = schema.oneOf([
  schema.literal('true_positive'),
  schema.literal('false_positive'),
  schema.literal('other'),
]);

export const trailPageSchema = schema.number({
  min: 1,
  max: MAX_TRAIL_PAGE,
  defaultValue: 1,
  validate: isInteger,
});

export const trailPerPageSchema = schema.number({
  min: 1,
  max: MAX_TRAIL_PER_PAGE,
  defaultValue: DEFAULT_TRAIL_PER_PAGE,
  validate: isInteger,
});

export const trailIdSchema = (): Type<string> =>
  boundedString({ minLength: 1, maxLength: MAX_TRAIL_ID_LENGTH });

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractRequest, ContractResponse } from '../contract/types';
import type { RequestMatcher } from './request_match';
import { countConditions, matchesRequest } from './request_match';
import type { ResponseOrigin } from './stored_responses';

/** A fixture or recording that can answer an operation's requests. */
export interface Candidate {
  readonly origin: ResponseOrigin;
  readonly when?: RequestMatcher;
  readonly conditions: number;
  /** One response, or a sequence served in turn. */
  readonly responses: readonly ContractResponse[];
}

export const toCandidate = (
  origin: ResponseOrigin,
  when: RequestMatcher | undefined,
  responses: readonly ContractResponse[]
): Candidate => ({
  origin,
  ...(when === undefined ? {} : { when }),
  conditions: when === undefined ? 0 : countConditions(when),
  responses,
});

/** The most specific candidate whose matcher the request meets, in order among equals. */
export const bestMatch = (
  entries: readonly Candidate[],
  request: ContractRequest
): Candidate | undefined =>
  entries
    .filter(({ when }) => when !== undefined && matchesRequest(when, request))
    .reduce<Candidate | undefined>(
      (best, entry) => (best === undefined || entry.conditions > best.conditions ? entry : best),
      undefined
    );

/** The most specific candidate the request matches, else the first without a matcher. */
export const selectCandidate = (
  entries: readonly Candidate[],
  request: ContractRequest
): Candidate | undefined =>
  bestMatch(entries, request) ?? entries.find(({ when }) => when === undefined);

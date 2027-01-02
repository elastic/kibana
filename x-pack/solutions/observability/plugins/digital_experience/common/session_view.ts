/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { pick, pickBy } from 'lodash';
import { encode, safeDecode } from '@kbn/rison';
import { lazySchema, z } from '@kbn/zod/v4';
import { EXPERIENCE_RATINGS } from './experience_rating';
import { SESSION_FACETS_PARAM_MAX_LENGTH, sessionFacetsParamIssue } from './session_facets';
import {
  SESSIONS_LIST_MAX_FACET_LENGTHS,
  SESSIONS_LIST_MAX_FRUSTRATION_FILTER_LENGTH,
  SESSIONS_LIST_MAX_SEARCH_LENGTH,
} from './sessions';

// Allow for escaping the already encoded `facets` inside the view.
export const SESSION_VIEW_MAX_LENGTH = 32768;

const text = (max: number) => z.string().min(1).max(max).optional();

const sessionViewSchema = lazySchema(() =>
  z
    .strictObject({
      version: z.literal(1),
      search: text(SESSIONS_LIST_MAX_SEARCH_LENGTH),
      browser: text(SESSIONS_LIST_MAX_FACET_LENGTHS.browser),
      os: text(SESSIONS_LIST_MAX_FACET_LENGTHS.os),
      device: text(SESSIONS_LIST_MAX_FACET_LENGTHS.device),
      country: text(SESSIONS_LIST_MAX_FACET_LENGTHS.country),
      appVersion: text(SESSIONS_LIST_MAX_FACET_LENGTHS.appVersion),
      entryPage: text(SESSIONS_LIST_MAX_FACET_LENGTHS.entryPage),
      facets: text(SESSION_FACETS_PARAM_MAX_LENGTH),
      duration: z.enum(['under10s', '10sTo1m', '1mTo5m', '5mTo30m', 'over30m']).optional(),
      experience: z.enum(EXPERIENCE_RATINGS).optional(),
      withJsErrors: z.boolean().optional(),
      withFailedRequests: z.boolean().optional(),
      withFrustration: z.boolean().optional(),
      withReplay: z.boolean().optional(),
      withoutUser: z.boolean().optional(),
      frustrationTarget: text(SESSIONS_LIST_MAX_FRUSTRATION_FILTER_LENGTH),
      frustrationPage: text(SESSIONS_LIST_MAX_FRUSTRATION_FILTER_LENGTH),
      visitedPage: text(SESSIONS_LIST_MAX_FACET_LENGTHS.entryPage),
      failedRequestPage: text(SESSIONS_LIST_MAX_FACET_LENGTHS.entryPage),
      exitPage: text(SESSIONS_LIST_MAX_FACET_LENGTHS.entryPage),
    })
    .refine((query) => !query.facets || !sessionFacetsParamIssue(query.facets, query))
);

type SessionView = z.infer<typeof sessionViewSchema>;

export const sessionViewFilterKeys = () =>
  sessionViewSchema.keyof().options.filter((key) => key !== 'version');

export const encodeSessionView = (filters: Omit<SessionView, 'version'>): string =>
  encode({ version: 1, ...pickBy(pick(filters, sessionViewFilterKeys()), Boolean) });

export const decodeSessionView = (input: string): SessionView | undefined =>
  input && input.length <= SESSION_VIEW_MAX_LENGTH
    ? sessionViewSchema.safeParse(safeDecode(input)).data
    : undefined;

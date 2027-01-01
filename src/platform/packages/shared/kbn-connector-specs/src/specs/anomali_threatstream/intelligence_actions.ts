/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { definedParams, tsRequest, tsSend } from './client';
import {
  DEFAULT_CLASSIFICATION,
  GetImportSessionInputSchema,
  GetIndicatorReputationInputSchema,
  GetObservableInputSchema,
  ImportObservablesInputSchema,
  SearchIntelligenceInputSchema,
  UpdateObservableInputSchema,
  type GetImportSessionInput,
  type GetIndicatorReputationInput,
  type GetObservableInput,
  type ImportObservablesInput,
  type SearchIntelligenceInput,
  type UpdateObservableInput,
} from './types';

const INTELLIGENCE_PATH = '/api/v2/intelligence/';

/** The query key each value match sends the value in. */
const VALUE_KEYS = {
  exact: 'value',
  contains: 'value__contains',
  startswith: 'value__startswith',
} as const;

/** The key the import-without-approval body carries each observable type's value in. */
const IMPORT_VALUE_KEYS = {
  domain: 'domain',
  email: 'email',
  ip: 'srcip',
  md5: 'md5',
  url: 'url',
} as const;

/** Import with approval: one multipart form, the observable values one per line in datatext. */
const buildApprovalForm = (input: ImportObservablesInput): FormData => {
  const form = new FormData();
  form.append('datatext', input.observables.map((observable) => observable.value).join('\n'));
  form.append('classification', input.classification ?? DEFAULT_CLASSIFICATION);
  if (input.threatType !== undefined) form.append('threat_type', input.threatType);
  if (input.confidence !== undefined) form.append('confidence', String(input.confidence));
  if (input.tlp !== undefined) form.append('tlp', input.tlp);
  if (input.expirationTs !== undefined) form.append('expiration_ts', input.expirationTs);
  if (input.tags !== undefined) form.append('tags', JSON.stringify(input.tags));
  return form;
};

/** Import without approval: a JSON body with global settings (meta) and one object per observable. */
const buildDirectBody = (input: ImportObservablesInput) => ({
  meta: {
    ...definedParams({
      classification: input.classification ?? DEFAULT_CLASSIFICATION,
      confidence: input.confidence,
      threat_type: input.threatType,
      tlp: input.tlp,
      expiration_ts: input.expirationTs,
    }),
    ...(input.tags === undefined ? {} : { tags: input.tags }),
  },
  objects: input.observables.map((observable) => ({
    [IMPORT_VALUE_KEYS[observable.type]]: observable.value,
    itype: observable.itype,
  })),
});

export const intelligenceActions: ConnectorSpec['actions'] = {
  searchIntelligence: {
    isTool: true,
    scope: 'read',
    description:
      'Search ThreatStream observables (IPs, domains, URLs, hashes, emails) by value, type, indicator type, minimum confidence, status, TLP, threat type or source feed id, or with an advanced query. Returns one page: meta (limit, offset, next, total_count) and objects; call again with offset to page.',
    input: SearchIntelligenceInputSchema,
    handler: async (ctx, input: SearchIntelligenceInput) =>
      tsRequest(ctx, 'searchIntelligence', {
        method: 'GET',
        path: INTELLIGENCE_PATH,
        params: definedParams({
          ...(input.value === undefined
            ? {}
            : { [VALUE_KEYS[input.valueMatch ?? 'exact']]: input.value }),
          type: input.type,
          itype: input.itype,
          ['confidence__gte']: input.minConfidence,
          status: input.status,
          tlp: input.tlp,
          threat_type: input.threatType,
          feed_id: input.feedId,
          q: input.query,
          order_by: input.orderBy,
          limit: input.limit,
          offset: input.offset,
        }),
      }),
  },

  getIndicatorReputation: {
    isTool: true,
    scope: 'read',
    description:
      'Look up one exact IP, domain, URL, file hash or email in ThreatStream. Returns the active observable records for that value with confidence (0-100), meta.severity, threat_type, itype, tags and source. An empty objects list means ThreatStream has no active record; set includeInactive to also check inactive and false-positive records. Returns at most 20 records (meta.total_count tells how many match); page through more with searchIntelligence. ThreatStream scores only domain, IP and URL observables; other types carry the confidence of their source.',
    input: GetIndicatorReputationInputSchema,
    handler: async (ctx, input: GetIndicatorReputationInput) =>
      tsRequest(ctx, 'getIndicatorReputation', {
        method: 'GET',
        path: INTELLIGENCE_PATH,
        params: definedParams({
          value: input.value,
          type: input.type,
          status: input.includeInactive ? undefined : 'active',
        }),
      }),
  },

  getObservable: {
    isTool: true,
    scope: 'read',
    description:
      'Fetch one ThreatStream observable by its numeric id (from searchIntelligence or getIndicatorReputation). Returns meta and objects, which holds the record or is empty when ThreatStream returned no observable with this id. Read objects only: meta describes the ThreatStream page, not the match.',
    input: GetObservableInputSchema,
    handler: async (ctx, input: GetObservableInput) => {
      const page = await tsRequest<{ objects: Array<{ id: number | string }> }>(
        ctx,
        'getObservable',
        { method: 'GET', path: INTELLIGENCE_PATH, params: { id: input.id } }
      );
      // ThreatStream documents id as not available for filtering, so it might answer with other
      // observables: keep only the one asked for.
      return {
        ...page,
        objects: page.objects.filter((observable) => Number(observable.id) === input.id),
      };
    },
  },

  // Writes shared threat intelligence for the whole organization; it cannot be undone here.
  importObservables: {
    isTool: false,
    scope: 'write',
    description:
      'Import observables into ThreatStream. requireApproval true (default) creates an import session a person approves in ThreatStream and returns import_session_id, job_id and success; check it with getImportSession. requireApproval false makes the observables active at once (needs the Approve Intelligence permission, 10 MB body limit) and returns the HTTP status ThreatStream answered with (202 means accepted, not that every observable was imported).',
    input: ImportObservablesInputSchema,
    handler: async (ctx, input: ImportObservablesInput) => {
      if (input.requireApproval === false) {
        const response = await tsSend(ctx, 'importObservables', {
          method: 'PATCH',
          path: INTELLIGENCE_PATH,
          data: buildDirectBody(input),
        });
        return { status: response.status, response: response.data };
      }
      return tsRequest(ctx, 'importObservables', {
        method: 'POST',
        path: `${INTELLIGENCE_PATH}import/`,
        data: buildApprovalForm(input),
      });
    },
  },

  getImportSession: {
    isTool: true,
    scope: 'read',
    description:
      'Return one ThreatStream import session by its import_session_id: its status (for example processing, errors or done) and, when done, numIndicators and numRejected.',
    input: GetImportSessionInputSchema,
    handler: async (ctx, input: GetImportSessionInput) =>
      tsRequest(ctx, 'getImportSession', {
        method: 'GET',
        path: `/api/v1/importsession/${input.id}/`,
      }),
  },

  // Changes shared intelligence for the whole organization (can mark it inactive or false positive).
  updateObservable: {
    isTool: false,
    scope: 'destroy',
    description:
      'Change one observable by id: status (active, inactive, falsepos), confidence, expiration time, TLP and tags, in one request. Give at least one field. Read the result with getObservable.',
    input: UpdateObservableInputSchema,
    handler: async (ctx, input: UpdateObservableInput) =>
      tsRequest(ctx, 'updateObservable', {
        method: 'PATCH',
        path: `${INTELLIGENCE_PATH}${input.id}/`,
        data: {
          ...definedParams({
            status: input.status,
            confidence: input.confidence,
            expiration_ts: input.expirationTs,
            tlp: input.tlp,
          }),
          ...(input.tags === undefined ? {} : { tags: input.tags }),
        },
      }),
  },
};

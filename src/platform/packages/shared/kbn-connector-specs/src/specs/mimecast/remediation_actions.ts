/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import {
  gatewayPost,
  mimecastResponse,
  paginationMeta,
  responseHeader,
  vendorError,
  vendorTime,
} from './client';
import { THREAT_FEED_NEXT_TOKEN_HEADER, THREAT_FEED_NO_RESULT } from './constants';
import type {
  CreateRemediationIncidentInput,
  FindRemediationIncidentsInput,
  GetRemediationIncidentInput,
  GetThreatFeedInput,
} from './types';
import {
  CreateRemediationIncidentInputSchema,
  FindRemediationIncidentsInputSchema,
  GetRemediationIncidentInputSchema,
  GetThreatFeedInputSchema,
} from './types';

export const remediationActions: ConnectorSpec['actions'] = {
  createRemediationIncident: {
    isTool: false,
    scope: 'destroy',
    description:
      'Open a Mimecast threat remediation incident that removes delivered mail from mailboxes. Choose searchBy hash, url or message_ids and give the matching value, plus a reason. Optional start and end limit the delivery window (default: the last calendar month up to now). Returns the incident id and code; check progress with getRemediationIncident.',
    input: CreateRemediationIncidentInputSchema,
    handler: async (ctx, input: CreateRemediationIncidentInput) =>
      gatewayPost(ctx, 'createRemediationIncident', '/api/ttp/remediation/v2/create', {
        searchBy: input.searchBy,
        reason: input.reason,
        hash: input.hash,
        url: input.url,
        messageIds: input.messageIds,
        start: vendorTime(input.start),
        end: vendorTime(input.end),
      }),
  },

  getRemediationIncident: {
    isTool: true,
    scope: 'read',
    description:
      'Get one Mimecast threat remediation incident by id (from findRemediationIncidents): type, reason, search criteria and the counts identified, successful, failed, restored and excluded, to confirm a pull-back finished.',
    input: GetRemediationIncidentInputSchema,
    handler: async (ctx, input: GetRemediationIncidentInput) =>
      gatewayPost(ctx, 'getRemediationIncident', '/api/ttp/remediation/get-incident', {
        id: input.id,
      }),
  },

  findRemediationIncidents: {
    isTool: true,
    scope: 'read',
    description:
      'Find Mimecast threat remediation incidents, for example to look up the id of an incident before calling getRemediationIncident. Give at least one of start, end, searchBy or filterBy. searchBy searches one field (all, code, file_hash, reason); filterBy filters by incident type (notify_only, automatic, manual, restore). Returns one page of incidents with id, code, type, reason, create and modified times, remediatedBy and the identified, successful, failed, restored and excluded message counts. One page per call (pageSize default 25, at most 100): pass meta.pagination.next back as pageToken.',
    input: FindRemediationIncidentsInputSchema,
    handler: async (ctx, input: FindRemediationIncidentsInput) =>
      gatewayPost(
        ctx,
        'findRemediationIncidents',
        '/api/ttp/remediation/find-incidents',
        {
          start: vendorTime(input.start),
          end: vendorTime(input.end),
          searchBy: input.searchBy,
          filterBy: input.filterBy,
        },
        paginationMeta(input.pageSize, input.pageToken)
      ),
  },

  getThreatFeed: {
    isTool: true,
    scope: 'read',
    description:
      'Get the Mimecast threat intelligence malware feed: feedType malware_customer (your account, default) or malware_grid (all customers), fileType csv (default) or stix, for a window of at most the last 7 days (start, end; default end is now); token continues the feed from a previous response. Returns the feed text in content, cut to maxLength characters (default 20000; truncated is true and totalLength is the full length when it was cut). The malware_grid feed can be hundreds of KB: keep the window short. content is empty and noResults true when Mimecast has no feed data for the window. nextToken is the token of the next part of the feed (null when Mimecast returns none): pass it back as token to continue the feed. Needs the Threat Intel feature on the account.',
    input: GetThreatFeedInputSchema,
    handler: async (ctx, input: GetThreatFeedInput) => {
      const { data: answer, headers } = await mimecastResponse<unknown>(
        ctx,
        'getThreatFeed',
        {
          method: 'post',
          url: '/api/ttp/threat-intel/get-feed',
          responseType: 'text',
          data: {
            data: [
              {
                feedType: input.feedType,
                fileType: input.fileType,
                start: vendorTime(input.start),
                end: vendorTime(input.end),
                token: input.token,
              },
            ],
          },
        },
        THREAT_FEED_NO_RESULT
      );
      const noResults = vendorError(answer)?.code === THREAT_FEED_NO_RESULT;
      const text = noResults ? '' : typeof answer === 'string' ? answer : JSON.stringify(answer);
      return {
        fileType: input.fileType ?? 'csv',
        noResults,
        nextToken: responseHeader(headers, THREAT_FEED_NEXT_TOKEN_HEADER),
        truncated: text.length > input.maxLength,
        totalLength: text.length,
        content: text.slice(0, input.maxLength),
      };
    },
  },
};

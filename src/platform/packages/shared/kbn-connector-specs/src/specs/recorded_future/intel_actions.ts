/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { API_ORIGIN, DEFAULT_ENRICH_FIELDS } from './constants';
import type {
  EnrichIndicatorInput,
  FetchAnalystNotesInput,
  SearchDetectionRulesInput,
} from './types';
import {
  EnrichIndicatorInputSchema,
  FetchAnalystNotesInputSchema,
  SearchDetectionRulesInputSchema,
} from './types';

export const intelActions: ConnectorSpec['actions'] = {
  enrichIndicator: {
    isTool: true,
    scope: 'read',
    description:
      'Look up one indicator (IP address, domain, URL, file hash or CVE) in Recorded Future and return its risk score (data.risk.score, 0 to 99), ' +
      'the triggered risk rules with evidence (data.risk.evidenceDetails) and Intelligence Card context. ' +
      'Use it first when deciding whether an indicator is worth escalating.',
    input: EnrichIndicatorInputSchema,
    handler: async (ctx, input: EnrichIndicatorInput) => {
      const { type, id, fields = [...DEFAULT_ENRICH_FIELDS], metadata } = input;
      const { data } = await ctx.client.get(`${API_ORIGIN}/v2/${type}/${encodeURIComponent(id)}`, {
        params: { fields: fields.join(','), metadata },
      });
      return data;
    },
  },

  searchDetectionRules: {
    isTool: true,
    scope: 'read',
    description:
      'Search Recorded Future Insikt Group detection rules by type (sigma, yara, snort), entity, title, Insikt note id or created and updated range, ' +
      'and return the rule sets with their rule content (result[].rules[].content). Returns one page with count, total_count and next_offset; ' +
      'pass next_offset as offset for the next page.',
    input: SearchDetectionRulesInputSchema,
    handler: async (ctx, input: SearchDetectionRulesInput) => {
      const { limit, offset, ...filter } = input;
      const { data } = await ctx.client.post(`${API_ORIGIN}/detection-rule/search`, {
        filter,
        limit,
        offset,
      });
      return data;
    },
  },

  fetchAnalystNotes: {
    isTool: true,
    scope: 'read',
    description:
      'Search published Recorded Future analyst notes (Insikt Group research and your enterprise notes) by entity, topic, title or published date. ' +
      'limit is at most 25 (below the vendor maximum of 1000): every note includes its text and a larger page can exceed the 1 MB Kibana response limit. Returns one page in data with counts and next_offset; ' +
      'pass next_offset as from for the next page.',
    input: FetchAnalystNotesInputSchema,
    handler: async (ctx, input: FetchAnalystNotesInput) => {
      const { data } = await ctx.client.post(`${API_ORIGIN}/analyst-note/search`, input);
      return data;
    },
  },
};

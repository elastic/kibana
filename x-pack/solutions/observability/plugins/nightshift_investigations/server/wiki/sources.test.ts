/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_WIKI_SOURCES, connectorIdsFromToolCalls, mergeSources } from './sources';

describe('mergeSources', () => {
  it('adds the incoming ids to the stored ones without repeats', () => {
    expect(mergeSources(['customer-0'], ['elastic-pagerduty', 'customer-0'])).toEqual([
      'customer-0',
      'elastic-pagerduty',
    ]);
  });

  it('keeps the stored ids when nothing new arrives', () => {
    expect(mergeSources(['customer-0'], undefined)).toEqual(['customer-0']);
  });

  it('drops values that are not ids, and keeps the newest ids past the cap', () => {
    const many = Array.from({ length: MAX_WIKI_SOURCES + 3 }, (_, index) => `connector-${index}`);

    const merged = mergeSources(['bad id with spaces', ''], many);

    expect(merged).toHaveLength(MAX_WIKI_SOURCES);
    expect(merged[merged.length - 1]).toBe(`connector-${MAX_WIKI_SOURCES + 2}`);
    expect(merged).not.toContain('bad id with spaces');
  });
});

describe('connectorIdsFromToolCalls', () => {
  it('reads the connector id of each call, once, and names Slack reads', () => {
    expect(
      connectorIdsFromToolCalls([
        {
          tool_id: 'nightshift_sandbox_bash',
          params: { connector_id: 'customer-0', command: 'x' },
        },
        { tool_id: 'nightshift_sandbox_bash', params: { connector_id: 'customer-0' } },
        { tool_id: 'nightshift_sandbox_bash', params: { command: 'ls' } },
        { tool_id: 'platform.nightshift.slack_read', params: { subAction: 'listChannels' } },
        { tool_id: 'nightshift_sandbox_bash', params: { connector_id: 'elastic-pagerduty' } },
      ])
    ).toEqual(['customer-0', 'slack', 'elastic-pagerduty']);
  });

  it('returns nothing for a round that used no connector', () => {
    expect(connectorIdsFromToolCalls([{ tool_id: 'attachments.read', params: {} }])).toEqual([]);
  });
});

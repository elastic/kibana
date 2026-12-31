/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  answer,
  API,
  gatewayFail,
  httpError,
  inputOf,
  mockClient,
  run,
  sent,
} from './test_helpers';

describe('remediation actions', () => {
  it('createRemediationIncident posts one item with the search value and window', async () => {
    const incident = { id: 'inc-1', code: 'TR-1', reason: 'phish', searchCriteria: {} };
    answer({ meta: { status: 200 }, data: [incident], fail: [] });
    const result = await run('createRemediationIncident', {
      searchBy: 'hash',
      hash: ' 5d41402abc4b2a76b9719d911017c592 ',
      reason: 'phish',
      start: '2026-12-01T01:00:00.250+01:00',
    });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/api/ttp/remediation/v2/create`,
      data: {
        data: [
          {
            searchBy: 'hash',
            hash: '5d41402abc4b2a76b9719d911017c592',
            reason: 'phish',
            start: '2026-12-01T00:00:00+0000',
          },
        ],
      },
    });
    expect(result).toEqual({ meta: { status: 200 }, data: [incident], fail: [] });
  });

  it('createRemediationIncident throws the fail[] code of an HTTP 200 answer', async () => {
    answer(gatewayFail('err_validation_invalid_hash', 'Invalid hash'));
    await expect(
      run('createRemediationIncident', { searchBy: 'hash', hash: 'x', reason: 'phish' })
    ).rejects.toThrow(
      'Mimecast createRemediationIncident failed: err_validation_invalid_hash: Invalid hash'
    );
  });

  it('getRemediationIncident posts the id and returns the incident', async () => {
    const incident = { id: 'inc-1', identified: 3, successful: 3, failed: 0 };
    answer({ data: [incident], fail: [] });
    const result = await run('getRemediationIncident', { id: 'inc-1' });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/api/ttp/remediation/get-incident`,
      data: { data: [{ id: 'inc-1' }] },
    });
    expect(result).toEqual({ data: [incident], fail: [] });
  });

  it('findRemediationIncidents sends the filters and the page meta', async () => {
    const body = {
      meta: { pagination: { next: 'tok-2', totalCount: 30 } },
      data: [{ incidents: [{ id: 'inc-1' }] }],
      fail: [],
    };
    answer(body);
    const result = await run('findRemediationIncidents', {
      filterBy: [{ fieldName: 'type', value: 'manual' }],
      searchBy: { fieldName: 'reason', value: 'phish' },
      pageSize: 10,
      pageToken: 'tok-1',
    });
    expect(sent().data).toEqual({
      meta: { pagination: { pageSize: 10, pageToken: 'tok-1' } },
      data: [
        {
          searchBy: { fieldName: 'reason', value: 'phish' },
          filterBy: [{ fieldName: 'type', value: 'manual' }],
        },
      ],
    });
    expect(result).toEqual(body);
  });

  it('getThreatFeed reads the feed as text and returns it', async () => {
    answer('timestamp,sha256\n2026-12-01,abc\n');
    const result = await run('getThreatFeed', {
      feedType: 'malware_grid',
      fileType: 'csv',
      token: ' tok-2 ',
    });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/api/ttp/threat-intel/get-feed`,
      responseType: 'text',
      data: { data: [{ feedType: 'malware_grid', fileType: 'csv', token: 'tok-2' }] },
    });
    expect(result).toEqual({
      content: 'timestamp,sha256\n2026-12-01,abc\n',
      fileType: 'csv',
      noResults: false,
      nextToken: null,
      truncated: false,
      totalLength: 32,
    });
  });

  it.each([['x-mc-threat-feed-next-token'], ['X-MC-Threat-Feed-Next-Token']])(
    'getThreatFeed returns the %s response header as nextToken',
    async (header) => {
      mockClient.request.mockResolvedValueOnce({
        data: 'timestamp,sha256\n',
        headers: { 'content-type': 'text/csv', [header]: 'tok-3' },
      });
      await expect(run('getThreatFeed', {})).resolves.toMatchObject({ nextToken: 'tok-3' });
    }
  );

  it('getThreatFeed accepts a maxLength of 100000 and refuses 100001', () => {
    const schema = inputOf('getThreatFeed');
    expect(schema.safeParse({ maxLength: 100000 }).success).toBe(true);
    expect(schema.safeParse({ maxLength: 100001 }).success).toBe(false);
  });

  it('getThreatFeed returns empty content with noResults for the no-data code', async () => {
    answer(
      JSON.stringify(gatewayFail('err_threat_intel_feed_no_result_found', 'No results found'))
    );
    await expect(run('getThreatFeed', { fileType: 'stix' })).resolves.toEqual({
      content: '',
      fileType: 'stix',
      noResults: true,
      nextToken: null,
      truncated: false,
      totalLength: 0,
    });
  });

  it('throws the platform error of a 429 once, without a retry', async () => {
    mockClient.request.mockRejectedValueOnce(httpError(429, ''));
    await expect(run('getRemediationIncident', { id: 'inc-1' })).rejects.toThrow(
      'Request failed with status code 429'
    );
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });

  it('getThreatFeed throws a fail[] code other than the no-data code', async () => {
    answer(JSON.stringify(gatewayFail('err_threat_intel_feed_invalid', 'Bad window')));
    await expect(run('getThreatFeed', {})).rejects.toThrow(
      'Mimecast getThreatFeed failed: err_threat_intel_feed_invalid: Bad window'
    );
  });
});

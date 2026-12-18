/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ACTION_ID,
  API,
  httpError,
  mockClient,
  parse,
  REPEAT,
  run,
  THREAT_ID,
} from './test_helpers';

describe('threat actions', () => {
  it('listThreats sends the filters as query parameters, arrays repeated', async () => {
    const page = { threats: [{ threatId: THREAT_ID }], pageNumber: 2, nextPageNumber: 3 };
    mockClient.get.mockResolvedValueOnce({ data: page });
    const input = {
      filter: 'receivedTime gte 2026-11-01T00:00:00Z',
      pageSize: 10,
      pageNumber: 2,
      attackType: 'Phishing: Credential',
      remediationStatus: ['Auto-Remediated', 'Remediated'],
      customerOverride: ['Custom Rule'],
      campaignId: THREAT_ID,
    };
    await expect(run('listThreats', input)).resolves.toEqual(page);
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/threats`, { params: input, ...REPEAT });
  });

  it('listThreats without a filter sends no paging fields', async () => {
    const page = { threats: [{ threatId: THREAT_ID }] };
    mockClient.get.mockResolvedValueOnce({ data: page });
    await expect(run('listThreats', {})).resolves.toEqual(page);
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/threats`, { params: {}, ...REPEAT });
  });

  it('listThreats rejects a value outside the spec enum and a page size over 100', () => {
    expect(parse('listThreats', { attackType: 'phishing' }).success).toBe(false);
    expect(parse('listThreats', { pageSize: 100 }).success).toBe(true);
    expect(parse('listThreats', { pageSize: 101 }).success).toBe(false);
    expect(parse('listThreats', { customerOverride: [] }).success).toBe(false);
  });

  it('getThreat reads one threat with its messages', async () => {
    const threat = { threatId: THREAT_ID, recipientCount: 1, messages: [{ subject: 'Invoice' }] };
    mockClient.get.mockResolvedValueOnce({ data: threat });
    await expect(run('getThreat', { threatId: THREAT_ID })).resolves.toEqual(threat);
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/threats/${THREAT_ID}`, {});
  });

  it('getThreat rejects a threat ID that is not a UUID and takes no page size', () => {
    expect(parse('getThreat', { threatId: '../cases' }).success).toBe(false);
    expect(parse('getThreat', { threatId: THREAT_ID, pageSize: 5 }).success).toBe(false);
  });

  it('accepts a threat ID in UUID shape without the RFC 4122 variant bits', () => {
    const threatId = 'bf255f2d-a2ad-3f50-5075-fdcc24308bbd';
    expect(parse('getThreat', { threatId }).success).toBe(true);
    expect(parse('remediateThreat', { threatId, action: 'remediate' }).success).toBe(true);
    expect(parse('getThreatActionStatus', { threatId, actionId: threatId }).success).toBe(true);
  });

  it('getThreat throws the platform error of an unknown threat', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(404, { message: 'Threat does not exist' }));
    await expect(run('getThreat', { threatId: THREAT_ID })).rejects.toThrow('status code 404');
  });

  it('remediateThreat posts the action and returns the action ID', async () => {
    const accepted = {
      action_id: ACTION_ID,
      status_url: `${API}/threats/${THREAT_ID}/actions/${ACTION_ID}`,
      tenantId: null,
      tenantName: null,
    };
    mockClient.post.mockResolvedValueOnce({ status: 202, data: accepted });
    await expect(
      run('remediateThreat', { threatId: THREAT_ID, action: 'unremediate' })
    ).resolves.toEqual(accepted);
    expect(mockClient.post).toHaveBeenCalledWith(`${API}/threats/${THREAT_ID}`, {
      action: 'unremediate',
    });
  });

  it('remediateThreat sends one request and throws a 429', async () => {
    mockClient.post.mockRejectedValueOnce(httpError(429));
    await expect(
      run('remediateThreat', { threatId: THREAT_ID, action: 'remediate' })
    ).rejects.toThrow('status code 429');
    expect(mockClient.post).toHaveBeenCalledTimes(1);
  });

  it('getThreatActionStatus reads the action of the threat', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { status: 'done', description: 'ok' } });
    await expect(
      run('getThreatActionStatus', { threatId: THREAT_ID, actionId: ACTION_ID })
    ).resolves.toEqual({ status: 'done', description: 'ok' });
    expect(mockClient.get).toHaveBeenCalledWith(
      `${API}/threats/${THREAT_ID}/actions/${ACTION_ID}`,
      {}
    );
  });

  it.each([
    ['listThreats', { filter: 'x'.repeat(513) }],
    ['listThreats', { pageSize: '10' }],
    ['listThreats', { source: 'everything' }],
    ['getThreat', {}],
    ['getThreat', { threatId: '' }],
    ['remediateThreat', { action: 'remediate' }],
    ['remediateThreat', { threatId: THREAT_ID, action: 'delete' }],
    ['getThreatActionStatus', { threatId: THREAT_ID }],
  ])('%s rejects invalid input case %#', (name, input) => {
    expect(parse(name, input).success).toBe(false);
  });
});

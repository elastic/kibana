/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AbnormalSecurity } from './abnormal_security';
import { API, ctx, httpError, mockClient, run, THREAT_ID } from './test_helpers';

describe('Abnormal AI connector', () => {
  it('ships for Agent Builder and Workflows; only the reads are agent tools', () => {
    expect(AbnormalSecurity.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
    const tools = Object.entries(AbnormalSecurity.actions)
      .filter(([, action]) => action.isTool)
      .map(([name]) => name);
    expect(tools).toHaveLength(11);
    expect(Object.keys(AbnormalSecurity.actions).filter((name) => !tools.includes(name))).toEqual([
      'remediateThreat',
      'updateCaseStatus',
      'submitFalseNegativeReport',
    ]);
  });

  it('is a technical preview with the connection test enabled', () => {
    expect(AbnormalSecurity.metadata.isTechnicalPreview).toBe(true);
    expect(AbnormalSecurity.test?.enabled).toBe(true);
  });

  it('offers the us and eu regions, us by default, and no URL field', () => {
    const parse = (config: Record<string, unknown>) => AbnormalSecurity.schema?.safeParse(config);
    expect(parse({})?.data).toEqual({ region: 'us' });
    expect(parse({ region: 'eu' })?.data).toEqual({ region: 'eu' });
    expect(parse({ region: 'https://api.example.com' })?.success).toBe(false);
  });

  it('builds the API host from the region, us when no region is set', async () => {
    mockClient.get.mockResolvedValue({ data: { threats: [] } });
    await AbnormalSecurity.test?.handler({ ...ctx, config: { region: 'eu' } });
    expect(mockClient.get).toHaveBeenCalledWith(
      'https://eu.rest.abnormalsecurity.com/v1/threats',
      {}
    );
    await AbnormalSecurity.test?.handler({ ...ctx, config: {} });
    expect(mockClient.get).toHaveBeenLastCalledWith(`${API}/threats`, {});
  });

  it('test lists threat IDs and reports how many were read', async () => {
    mockClient.get.mockResolvedValueOnce({
      data: { threats: [{ threatId: 'a' }, { threatId: 'b' }] },
    });
    await expect(AbnormalSecurity.test?.handler(ctx)).resolves.toEqual({
      message: 'Connected to Abnormal (region us): 2 threat IDs read',
    });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/threats`, {});
  });

  it('test fails on a response without a threats list', async () => {
    mockClient.get.mockResolvedValueOnce({ data: '<html>sign in</html>' });
    await expect(AbnormalSecurity.test?.handler(ctx)).rejects.toThrow(
      'Unexpected Abnormal response: no threats list'
    );
  });

  it('test throws the platform error of a rejected token', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(401));
    await expect(AbnormalSecurity.test?.handler(ctx)).rejects.toThrow('status code 401');
  });

  it('test throws the 403 of a token whose IP allowlist omits Kibana', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(403, { message: 'Forbidden' }));
    await expect(AbnormalSecurity.test?.handler(ctx)).rejects.toMatchObject({
      message: 'Request failed with status code 403',
      response: { status: 403 },
    });
  });
});

describe('state-changing actions', () => {
  const calls: Array<[string, Record<string, unknown>]> = [
    ['remediateThreat', { threatId: THREAT_ID, action: 'remediate' }],
    ['updateCaseStatus', { caseId: '1234', action: 'acknowledge_in_progress' }],
    [
      'submitFalseNegativeReport',
      { recipientEmail: 'a@example.com', senderEmail: 'b@example.com', subject: 'x' },
    ],
  ];

  it.each(calls)(
    '%s sends one request per call with no read first, also when repeated',
    async (name, input) => {
      mockClient.post.mockResolvedValue({ status: 202, data: {} });
      await run(name, input);
      await run(name, input);
      expect(mockClient.get).not.toHaveBeenCalled();
      expect(mockClient.post).toHaveBeenCalledTimes(2);
      expect(mockClient.post.mock.calls[0]).toEqual(mockClient.post.mock.calls[1]);
    }
  );
});

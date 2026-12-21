/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { ProofpointTap } from './proofpoint_tap';
import { API, ctx, httpError, mockClient, sentGetUrl } from './test_helpers';

const ACTIONS = [
  'decodeUrl',
  'fetchAllEvents',
  'fetchBlockedClickEvents',
  'fetchBlockedMessageEvents',
  'fetchDeliveredMessageEvents',
  'fetchIssues',
  'fetchPermittedClickEvents',
  'getCampaign',
  'getForensics',
  'getThreatSummary',
  'listCampaignIds',
  'listTopClickers',
  'listVeryAttackedPeople',
];

describe('Proofpoint TAP connector', () => {
  it('has the metadata, auth and actions of the design', () => {
    expect(ProofpointTap.metadata.id).toBe('.proofpoint_tap');
    expect(ProofpointTap.metadata.displayName).toBe('Proofpoint TAP');
    expect(ProofpointTap.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
    expect(
      ProofpointTap.auth?.types.map((type) => (typeof type === 'string' ? type : type.type))
    ).toEqual(['basic']);
    expect(Object.keys(ProofpointTap.actions).sort()).toEqual(ACTIONS);
  });

  it('exposes every action as a read-only tool', () => {
    for (const action of Object.values(ProofpointTap.actions)) {
      expect(action.isTool).toBe(true);
      expect(action.scope).toBe('read');
    }
  });

  it('has no config fields', () => {
    expect(ProofpointTap.schema?.safeParse({}).success).toBe(true);
  });

  describe('test', () => {
    const test = (context: ActionContext = ctx) => {
      if (!ProofpointTap.test) throw new Error('test handler missing');
      return ProofpointTap.test.handler(context);
    };

    it('reads the last minute of SIEM events', async () => {
      expect(ProofpointTap.test?.enabled).toBe(true);
      mockClient.get.mockResolvedValue({
        data: { queryEndTime: '2026-12-01T11:00:00Z', clicksPermitted: [] },
      });

      await expect(test()).resolves.toEqual({ message: 'Connected to Proofpoint TAP' });
      expect(sentGetUrl()).toBe(`${API}/v2/siem/all?format=JSON&sinceSeconds=60`);
    });

    it('fails when the answer is not a SIEM response', async () => {
      mockClient.get.mockResolvedValue({ data: '<html>sign in</html>' });

      await expect(test()).rejects.toThrow(
        'Proofpoint TAP answered without SIEM events; check the credential'
      );
    });

    it('fails on a 401 with its status', async () => {
      mockClient.get.mockRejectedValue(httpError(401));

      await expect(test()).rejects.toMatchObject({ response: { status: 401 } });
    });
  });
});

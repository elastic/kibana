/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { PolySwarm } from './polyswarm';
import { API, ctx, httpError, mockClient, ok, SHA256, UPLOAD_URL } from './test_helpers';

const AGENT_TOOLS = [
  'getAccountFeatures',
  'getHistoricalHunt',
  'getHistoricalHuntResults',
  'getIocsByHash',
  'getLiveHuntResults',
  'getRuleset',
  'getScanResult',
  'listRulesets',
  'listSandboxProviders',
  'sandboxTaskLatest',
  'sandboxTaskStatus',
  'searchHash',
  'searchIoc',
  'searchMetadata',
  'searchUrl',
];

const FILE = { fileName: 'a.txt', contentBase64: 'aGVsbG8=' };
const VM = { providerSlug: 'cape', vmSlug: 'win-10' };
/** A valid input for every action; a new action must be added here. */
const ACTION_INPUTS: Record<string, Record<string, unknown>> = {
  getAccountFeatures: {},
  searchHash: { hash: SHA256 },
  searchUrl: { url: 'https://example.com/' },
  searchIoc: { ip: '8.8.8.8' },
  searchMetadata: { query: 'hash.sha256:abc' },
  getIocsByHash: { hash: SHA256 },
  downloadArtifact: { hash: SHA256 },
  scanFile: FILE,
  scanUrl: { url: 'https://example.com/' },
  getScanResult: { scanId: '1' },
  rescanHash: { hash: SHA256 },
  rescanById: { scanId: '1' },
  createRuleset: { name: 'rule', yara: 'rule a { condition: true }' },
  getRuleset: { rulesetId: '1' },
  listRulesets: {},
  updateRuleset: { rulesetId: '1', name: 'rule' },
  deleteRuleset: { rulesetId: '1' },
  startLiveHunt: { rulesetId: '1' },
  stopLiveHunt: { rulesetId: '1' },
  getLiveHuntResults: {},
  deleteLiveFeed: { resultIds: ['1'] },
  startHistoricalHunt: { rulesetId: '1' },
  getHistoricalHunt: { huntId: '1' },
  getHistoricalHuntResults: { huntId: '1' },
  listSandboxProviders: {},
  sandboxFile: { ...FILE, ...VM },
  sandboxUrl: { url: 'https://example.com/', ...VM },
  sandboxArtifact: { artifactId: '1', ...VM },
  sandboxTaskStatus: { sandboxTaskId: '1' },
  sandboxTaskLatest: { sha256: SHA256, sandbox: 'cape' },
};
/** The submission protocol of PolySwarm: create, upload the content to the returned link, start. */
const SUBMIT_ACTIONS = ['scanFile', 'scanUrl', 'sandboxFile', 'sandboxUrl'];

describe('PolySwarm connector', () => {
  it('has the metadata, API key auth and both feature ids', () => {
    expect(PolySwarm.metadata).toMatchObject({
      id: '.polyswarm',
      displayName: 'PolySwarm',
      minimumLicense: 'enterprise',
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
    expect(PolySwarm.auth?.types).toEqual([
      expect.objectContaining({
        type: 'api_key_header',
        defaults: { headerField: 'Authorization' },
      }),
    ]);
    expect(PolySwarm.test?.enabled).toBe(true);
  });

  it('exposes the 30 actions, read-only ones as agent tools only', () => {
    const actions = Object.entries(PolySwarm.actions);
    expect(actions).toHaveLength(30);
    expect(
      actions
        .filter(([, a]) => a.isTool)
        .map(([name]) => name)
        .sort()
    ).toEqual(AGENT_TOOLS);
    expect(actions.filter(([, a]) => a.isTool).every(([, a]) => a.scope === 'read')).toBe(true);
    expect(
      ['updateRuleset', 'deleteRuleset', 'startLiveHunt', 'stopLiveHunt', 'deleteLiveFeed'].map(
        (name) => PolySwarm.actions[name].scope
      )
    ).toEqual(['destroy', 'destroy', 'destroy', 'destroy', 'destroy']);
  });

  it('defaults the community setting to the public community', () => {
    expect(PolySwarm.schema?.parse({})).toEqual({ community: 'default' });
    expect(PolySwarm.schema?.safeParse({ community: 'other' }).success).toBe(false);
  });

  describe('test handler', () => {
    const test = PolySwarm.test?.handler;

    it('reads the account and reports the connection', async () => {
      mockClient.request.mockResolvedValueOnce(ok({ features: [] }));
      await expect(test?.(ctx)).resolves.toEqual({ message: 'Connected to PolySwarm' });
      expect(mockClient.request).toHaveBeenCalledWith({
        method: 'GET',
        url: `${API}/public/accounts`,
      });
    });

    it('fails on a body without a result, such as an HTML page', async () => {
      mockClient.request.mockResolvedValueOnce({ data: '<html>login</html>' });
      await expect(test?.(ctx)).rejects.toThrow(
        'PolySwarm answered the account check with an unexpected body'
      );
    });

    it('fails on an invalid key', async () => {
      const error = httpError(401);
      mockClient.request.mockRejectedValueOnce(error);
      const thrown = await test?.(ctx).catch((e) => e);
      expect(thrown.message).toBe(
        "test: PolySwarm refused the request (401/403): the API key is invalid, or your plan does not include this feature; run getAccountFeatures to check the key and see the plan's features and quotas"
      );
      expect(thrown.cause).toBeUndefined();
    });
  });

  describe('requests per action', () => {
    it('covers every action', () => {
      expect(Object.keys(ACTION_INPUTS).sort()).toEqual(Object.keys(PolySwarm.actions).sort());
    });

    // Both answer shapes (an object and a list) are tried so that a second request that only
    // follows a well-formed first answer is also counted.
    it.each(Object.keys(ACTION_INPUTS))(
      '%s sends one request, three for a file or URL submission',
      async (name) => {
        const action = PolySwarm.actions[name];
        const input = action.input.parse(ACTION_INPUTS[name]);
        let most = 0;
        for (const result of [
          { id: '1', upload_url: UPLOAD_URL, status: 'PENDING' },
          [{ id: '1', created: '2026-01-01T00:00:00Z', sha256: SHA256 }],
        ]) {
          mockClient.request.mockReset();
          mockClient.request.mockResolvedValue(ok(result));
          await action.handler(ctx, input).catch(() => undefined);
          most = Math.max(most, mockClient.request.mock.calls.length);
        }
        expect(most).toBeGreaterThan(0);
        expect(most).toBeLessThanOrEqual(SUBMIT_ACTIONS.includes(name) ? 3 : 1);
      }
    );
  });
});

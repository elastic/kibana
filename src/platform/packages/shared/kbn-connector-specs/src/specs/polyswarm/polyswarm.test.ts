/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { PolySwarm } from './polyswarm';
import { API, ctx, httpError, mockClient, ok, parse, SHA256, UPLOAD_URL } from './test_helpers';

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
      isTechnicalPreview: true,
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

  it('requires the community setting, without a default', () => {
    expect(PolySwarm.schema?.safeParse({}).success).toBe(false);
    expect(PolySwarm.schema?.parse({ community: 'default' })).toEqual({ community: 'default' });
    expect(PolySwarm.schema?.parse({ community: 'private' })).toEqual({ community: 'private' });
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

    it('fails on an invalid key', async () => {
      const error = httpError(401);
      mockClient.request.mockRejectedValueOnce(error);
      await expect(test?.(ctx)).rejects.toBe(error);
    });
  });

  // The longest accepted value of each bounded field and the first refused one.
  const chars = (max: number) => ['a'.repeat(max), 'a'.repeat(max + 1)];
  const digits = (max: number) => ['1'.repeat(max), '1'.repeat(max + 1)];
  const url = (max: number) => chars(max).map((v) => `https://${v.slice('https://'.length)}`);
  it.each<[string, string, unknown[]]>([
    ['createRuleset', 'name', chars(255)],
    ['createRuleset', 'description', chars(2000)],
    ['createRuleset', 'yara', chars(1_048_576)],
    ['updateRuleset', 'name', chars(255)],
    ['updateRuleset', 'description', chars(2000)],
    ['updateRuleset', 'yara', chars(1_048_576)],
    ['listRulesets', 'name', chars(255)],
    ['listRulesets', 'offset', chars(2048)],
    ['getRuleset', 'rulesetId', digits(20)],
    ['deleteLiveFeed', 'resultIds', [Array(100).fill('1'), Array(101).fill('1')]],
    ['getLiveHuntResults', 'since', [31_536_000, 31_536_001]],
    ['getLiveHuntResults', 'family', chars(128)],
    ['getHistoricalHuntResults', 'family', chars(128)],
    ['getHistoricalHuntResults', 'ruleName', chars(128)],
    ['getHistoricalHuntResults', 'polyscoreLower', [1, 1.1]],
    ['getHistoricalHuntResults', 'polyscoreUpper', [1, 1.1]],
    ['searchMetadata', 'query', chars(4096)],
    ['searchMetadata', 'include', chars(128)],
    ['searchMetadata', 'exclude', chars(128)],
    ['searchMetadata', 'limit', [100, 101]],
    ['searchIoc', 'domain', chars(253)],
    ['searchUrl', 'url', url(2048)],
    ['scanFile', 'fileName', chars(255)],
    ['sandboxUrl', 'providerSlug', chars(128)],
    ['sandboxUrl', 'vmSlug', chars(128)],
    ['sandboxTaskLatest', 'sandbox', chars(128)],
  ])('%s bounds %s', (name, field, [longest, tooLong]) => {
    const issuesOf = (value: unknown) =>
      parse(name, { ...ACTION_INPUTS[name], [field]: value }).error?.issues;
    expect(issuesOf(longest)).toBeUndefined();
    expect(issuesOf(tooLong)).toEqual([
      expect.objectContaining({ code: 'too_big', path: [field] }),
    ]);
  });

  it('bounds archivePassword', () => {
    const input = (length: number) => ({
      ...FILE,
      archiveType: 'zip',
      archivePassword: 'a'.repeat(length),
    });
    expect(parse('scanFile', input(256)).success).toBe(true);
    expect(parse('scanFile', input(257)).success).toBe(false);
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

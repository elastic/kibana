/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ACCOUNT_ID, ok, post, resetMocksAroundEachTest, run, sent } from './test_helpers';
import { Cato } from './cato';

const policyRead = (
  policy: string,
  rules: Array<Record<string, unknown>>,
  revisions: Array<Record<string, unknown>> = []
) =>
  ok({
    policy: {
      [policy]: {
        policy: { enabled: true, rules: rules.map((rule) => ({ rule })) },
        revisions: { revision: revisions },
      },
    },
  });

const published = (status: string, errors: unknown[], revision: unknown) =>
  ok({ policy: { wanFirewall: { publishPolicyRevision: { status, errors, policy: revision } } } });

const updated = (policy: string, status = 'SUCCESS', errors: unknown[] = []) =>
  ok({
    policy: {
      [policy]: {
        updateRule: { status, errors, revision: { id: 'rev-1' }, rule: { rule: { id: 'r' } } },
      },
    },
  });

const fwRule = (id: string, ips: string[]) => ({
  id,
  name: `isolation ${id}`,
  action: 'BLOCK',
  source: {
    ip: ips,
    ipRange: [{ from: '198.51.100.1', to: '198.51.100.9' }],
    subnet: ['203.0.113.0/24'],
    site: [{ id: 's1', name: 'site' }],
    user: [],
  },
});

describe('Cato Networks policy actions', () => {
  resetMocksAroundEachTest();

  describe('publishPolicy', () => {
    it('publishes the pending revision of one policy', async () => {
      post.mockResolvedValueOnce(
        published('SUCCESS', [], { revision: { id: 'rev-2', name: 'soar' } })
      );
      await expect(run('publishPolicy', { policy: 'wanFirewall', name: 'soar' })).resolves.toEqual({
        status: 'SUCCESS',
        policy: 'wanFirewall',
        revision: { id: 'rev-2', name: 'soar' },
      });
      expect(sent(0).query).toContain('wanFirewall {');
      expect(sent(0).variables).toEqual({ accountId: ACCOUNT_ID, input: { name: 'soar' } });
    });

    it('fails with the Cato error code when there is nothing left to publish', async () => {
      post.mockResolvedValueOnce(
        published(
          'FAILURE',
          [{ errorCode: 'PolicyRevisionNotFound', errorMessage: 'Revision was not found' }],
          null
        )
      );
      await expect(run('publishPolicy', { policy: 'wanFirewall' })).rejects.toThrow(
        'publishPolicy: PolicyRevisionNotFound: Revision was not found'
      );
    });
  });

  describe('listFirewallRules', () => {
    it('reads the published policy with its unpublished revisions', async () => {
      post.mockResolvedValueOnce(
        policyRead(
          'wanFirewall',
          [fwRule('wan-1', ['10.0.0.1'])],
          [{ id: 'rev-3', state: 'UNPUBLISHED' }]
        )
      );
      await expect(
        run('listFirewallRules', { policy: 'wanFirewall', revisionType: 'PUBLIC' })
      ).resolves.toMatchObject({
        policy: 'wanFirewall',
        revisionType: 'PUBLIC',
        enabled: true,
        count: 1,
        unpublishedRevisions: [{ id: 'rev-3', state: 'UNPUBLISHED' }],
      });
      expect(sent(0).variables.revisionType).toBe('PUBLIC');
    });

    it('fails for a rule that is not in the policy', async () => {
      post.mockResolvedValueOnce(policyRead('internetFirewall', [fwRule('if-1', [])]));
      await expect(
        run('listFirewallRules', { policy: 'internetFirewall', ruleId: 'missing' })
      ).rejects.toThrow('listFirewallRules: rule missing not found in internetFirewall');
    });
  });

  describe('updateRuleSource', () => {
    it('sends one updateRule request with the source listFirewallRules returned', async () => {
      post.mockResolvedValueOnce(updated('internetFirewall'));
      const { source } = fwRule('if-1', ['192.0.2.10']);
      await expect(
        run('updateRuleSource', { policy: 'internetFirewall', ruleId: 'if-1', source })
      ).resolves.toEqual({
        policy: 'internetFirewall',
        ruleId: 'r',
        status: 'SUCCESS',
        errors: [],
        revision: { id: 'rev-1' },
      });
      expect(post).toHaveBeenCalledTimes(1);
      expect(sent(0).query).toContain('internetFirewall {');
      expect(sent(0).query).toContain('updateRule(input: $input)');
      expect(sent(0).variables).toEqual({
        accountId: ACCOUNT_ID,
        input: {
          id: 'if-1',
          rule: {
            source: {
              ip: ['192.0.2.10'],
              ipRange: [{ from: '198.51.100.1', to: '198.51.100.9' }],
              subnet: ['203.0.113.0/24'],
              host: [],
              site: [{ by: 'ID', input: 's1' }],
              globalIpRange: [],
              networkInterface: [],
              siteNetworkSubnet: [],
              floatingSubnet: [],
              user: [],
              usersGroup: [],
              group: [],
              systemGroup: [],
            },
          },
        },
      });
    });

    it('sends only the user lists for a clientConnectivity rule', async () => {
      post.mockResolvedValueOnce(updated('clientConnectivity'));
      await run('updateRuleSource', {
        policy: 'clientConnectivity',
        ruleId: 'cc-1',
        source: { user: [{ id: '12', name: 'user 12' }] },
      });
      expect(sent(0).variables.input).toEqual({
        id: 'cc-1',
        rule: { source: { user: [{ by: 'ID', input: '12' }], usersGroup: [] } },
      });
    });

    it.each([
      ['no source list', {}],
      ['only empty source lists', { user: [], usersGroup: [] }],
    ])('refuses a source with %s before any request', (_title, source) => {
      const result = Cato.actions.updateRuleSource.input.safeParse({
        policy: 'clientConnectivity',
        ruleId: 'cc-1',
        source,
      });
      expect(result.success).toBe(false);
      expect(JSON.stringify(result.error?.issues)).toContain('the source has no entries');
      expect(post).not.toHaveBeenCalled();
    });

    it('refuses an IP address list on a clientConnectivity rule before any request', () => {
      const result = Cato.actions.updateRuleSource.input.safeParse({
        policy: 'clientConnectivity',
        ruleId: 'cc-1',
        source: { user: [{ id: '12' }], ip: ['192.0.2.10'] },
      });
      expect(result.success).toBe(false);
      expect(JSON.stringify(result.error?.issues)).toContain('"keys":["ip"]');
      expect(post).not.toHaveBeenCalled();
    });

    it('fails with the Cato error code when Cato refuses the update', async () => {
      post.mockResolvedValueOnce(
        updated('wanFirewall', 'FAILURE', [
          { errorCode: 'ruleLocked', errorMessage: 'Rule is locked' },
        ])
      );
      await expect(
        run('updateRuleSource', {
          policy: 'wanFirewall',
          ruleId: 'wan-1',
          source: { ip: ['192.0.2.10'] },
        })
      ).rejects.toThrow('updateRuleSource: ruleLocked: Rule is locked');
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ACCOUNT_ID,
  gqlError,
  ok,
  post,
  resetMocksAroundEachTest,
  run,
  sent,
} from './test_helpers';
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

const ccRule = (users: string[]) => ({
  id: 'cc-1',
  name: 'Quarantine',
  action: 'BLOCK',
  source: {
    user: users.map((id) => ({ id, name: `user ${id}` })),
    usersGroup: [{ id: 'g1', name: 'group' }],
  },
});

const ccUsersOnly = (users: string[]) => ({
  id: 'cc-1',
  action: 'BLOCK',
  source: { user: users.map((id) => ({ id, name: `user ${id}` })), usersGroup: [] },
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

const fwIpsOnly = (id: string, ips: string[]) => ({
  id,
  action: 'BLOCK',
  source: { ip: ips, ipRange: [], subnet: [], site: [], user: [] },
});

const quarantine = { userId: '12', ruleId: 'cc-1' };
const isolation = { ip: '192.0.2.10', internetRuleId: 'if-1', wanRuleId: 'wan-1' };

describe('Cato Networks policy actions', () => {
  resetMocksAroundEachTest();

  describe('quarantineUser', () => {
    it('reads the private revision and writes the merged user list, keeping user groups', async () => {
      post.mockResolvedValueOnce(policyRead('clientConnectivity', [ccRule(['1'])]));
      post.mockResolvedValueOnce(updated('clientConnectivity'));
      await expect(run('quarantineUser', quarantine)).resolves.toEqual({
        outcome: 'applied',
        userId: '12',
        ruleId: 'cc-1',
        userCount: 2,
        revisionId: 'rev-1',
        publishRequired: true,
        policiesToPublish: ['clientConnectivity'],
      });
      expect(sent(0).variables).toEqual({ accountId: ACCOUNT_ID, revisionType: 'PRIVATE' });
      expect(sent(1).query).toContain('$input: ClientConnectivityUpdateRuleInput!');
      expect(sent(1).variables.input).toEqual({
        id: 'cc-1',
        rule: {
          source: {
            user: [
              { by: 'ID', input: '1' },
              { by: 'ID', input: '12' },
            ],
            usersGroup: [{ by: 'ID', input: 'g1' }],
          },
        },
      });
    });

    it('does not write when the user is already on the published rule', async () => {
      post.mockResolvedValueOnce(policyRead('clientConnectivity', [ccRule(['1', '12'])]));
      post.mockResolvedValueOnce(policyRead('clientConnectivity', [ccRule(['1', '12'])]));
      await expect(run('quarantineUser', quarantine)).resolves.toMatchObject({
        outcome: 'alreadyInState',
        userCount: 2,
        revisionId: null,
        publishRequired: false,
        policiesToPublish: [],
      });
      expect(post).toHaveBeenCalledTimes(2);
      expect(sent(1).variables).toEqual({ accountId: ACCOUNT_ID, revisionType: 'PUBLIC' });
    });

    it('asks for a publish when the user is on the rule only in the working copy', async () => {
      post.mockResolvedValueOnce(policyRead('clientConnectivity', [ccRule(['1', '12'])]));
      post.mockResolvedValueOnce(policyRead('clientConnectivity', [ccRule(['1'])]));
      await expect(run('quarantineUser', quarantine)).resolves.toMatchObject({
        outcome: 'alreadyInState',
        revisionId: null,
        publishRequired: true,
        policiesToPublish: ['clientConnectivity'],
      });
      expect(post).toHaveBeenCalledTimes(2);
    });

    it('refuses without writing when the rule has no source user', async () => {
      post.mockResolvedValueOnce(policyRead('clientConnectivity', [ccUsersOnly([])]));
      await expect(run('quarantineUser', quarantine)).rejects.toThrow(
        'quarantineUser: rule cc-1 has an empty source, so it already matches every user; add a placeholder user to the rule first'
      );
      expect(post).toHaveBeenCalledTimes(1);
    });

    it('fails with the Cato error and writes nothing when the rule read fails', async () => {
      post.mockResolvedValueOnce(gqlError('Access denied', 'Code116', { policy: null }));
      await expect(run('quarantineUser', quarantine)).rejects.toThrow(
        /^quarantineUser: Access denied \(Code116\)$/
      );
      expect(post).toHaveBeenCalledTimes(1);
    });

    it('refuses without writing when the rule is not a BLOCK rule', async () => {
      post.mockResolvedValueOnce(
        policyRead('clientConnectivity', [{ ...ccRule(['1', '12']), action: 'ALLOW' }])
      );
      await expect(run('quarantineUser', quarantine)).rejects.toThrow(
        'quarantineUser: rule cc-1 in clientConnectivity has action ALLOW; only a BLOCK rule can be used for containment'
      );
      expect(post).toHaveBeenCalledTimes(1);
    });
  });

  describe('unquarantineUser', () => {
    it('removes the user from the rule', async () => {
      post.mockResolvedValueOnce(policyRead('clientConnectivity', [ccRule(['1', '12'])]));
      post.mockResolvedValueOnce(updated('clientConnectivity'));
      await expect(run('unquarantineUser', quarantine)).resolves.toMatchObject({
        outcome: 'applied',
        userCount: 1,
        publishRequired: true,
        policiesToPublish: ['clientConnectivity'],
      });
      expect(sent(1).variables.input.rule.source.user).toEqual([{ by: 'ID', input: '1' }]);
    });

    it('refuses to remove the last user without writing', async () => {
      post.mockResolvedValueOnce(policyRead('clientConnectivity', [ccUsersOnly(['12'])]));
      await expect(run('unquarantineUser', quarantine)).rejects.toThrow(
        'unquarantineUser: 12 is the last user on rule cc-1; an empty source would block every user. Keep a placeholder user on the rule'
      );
      expect(post).toHaveBeenCalledTimes(1);
    });

    it('does not write when the user is not on the rule', async () => {
      post.mockResolvedValueOnce(policyRead('clientConnectivity', [ccRule(['1'])]));
      post.mockResolvedValueOnce(policyRead('clientConnectivity', [ccRule(['1'])]));
      await expect(run('unquarantineUser', quarantine)).resolves.toMatchObject({
        outcome: 'alreadyInState',
        publishRequired: false,
        policiesToPublish: [],
      });
      expect(post).toHaveBeenCalledTimes(2);
    });

    it('refuses to ask for a publish when the working copy has an empty source', async () => {
      post.mockResolvedValueOnce(policyRead('clientConnectivity', [ccUsersOnly([])]));
      post.mockResolvedValueOnce(policyRead('clientConnectivity', [ccUsersOnly(['12'])]));
      await expect(run('unquarantineUser', quarantine)).rejects.toThrow(
        'unquarantineUser: rule cc-1 in clientConnectivity has an empty source in the unpublished working copy; publishing it would block every user. Restore a source entry before publishing.'
      );
      expect(post).toHaveBeenCalledTimes(2);
      expect(sent(1).variables.revisionType).toBe('PUBLIC');
    });

    it('refuses without writing when the rule is not a BLOCK rule', async () => {
      post.mockResolvedValueOnce(
        policyRead('clientConnectivity', [{ ...ccRule(['1', '12']), action: 'ALLOW' }])
      );
      await expect(run('unquarantineUser', quarantine)).rejects.toThrow(
        'unquarantineUser: rule cc-1 in clientConnectivity has action ALLOW; only a BLOCK rule can be used for containment'
      );
      expect(post).toHaveBeenCalledTimes(1);
    });
  });

  describe('isolateHost', () => {
    it('isolating a host changes the working copy only and never publishes the policy', async () => {
      post.mockResolvedValueOnce(policyRead('internetFirewall', [fwRule('if-1', ['10.0.0.1'])]));
      post.mockResolvedValueOnce(policyRead('wanFirewall', [fwRule('wan-1', ['10.0.0.1'])]));
      post.mockResolvedValueOnce(updated('internetFirewall'));
      post.mockResolvedValueOnce(updated('wanFirewall'));
      await expect(run('isolateHost', isolation)).resolves.toEqual({
        outcome: 'applied',
        ip: '192.0.2.10',
        internetFirewall: { ruleId: 'if-1', outcome: 'applied' },
        wanFirewall: { ruleId: 'wan-1', outcome: 'applied' },
        publishRequired: true,
        policiesToPublish: ['internetFirewall', 'wanFirewall'],
      });
      expect(sent(2).query).toContain('$input: InternetFirewallUpdateRuleInput!');
      expect(sent(3).query).toContain('$input: WanFirewallUpdateRuleInput!');
      for (const [, body] of post.mock.calls) {
        expect(body.query).not.toContain('publishPolicyRevision');
      }
      expect(sent(2).variables.input).toEqual({
        id: 'if-1',
        rule: {
          source: {
            ip: ['10.0.0.1', '192.0.2.10'],
            ipRange: [{ from: '198.51.100.1', to: '198.51.100.9' }],
            subnet: ['203.0.113.0/24'],
            site: [{ by: 'ID', input: 's1' }],
            user: [],
          },
        },
      });
    });

    it('writes only the rule that does not have the address yet', async () => {
      post.mockResolvedValueOnce(
        policyRead('internetFirewall', [fwRule('if-1', ['10.0.0.1', '192.0.2.10'])])
      );
      post.mockResolvedValueOnce(policyRead('wanFirewall', [fwRule('wan-1', ['10.0.0.1'])]));
      post.mockResolvedValueOnce(
        policyRead('internetFirewall', [fwRule('if-1', ['10.0.0.1', '192.0.2.10'])])
      );
      post.mockResolvedValueOnce(updated('wanFirewall'));
      const result = await run('isolateHost', isolation);
      expect(result).toMatchObject({
        internetFirewall: { outcome: 'alreadyInState' },
        wanFirewall: { outcome: 'applied' },
        publishRequired: true,
        policiesToPublish: ['wanFirewall'],
      });
      expect(post).toHaveBeenCalledTimes(4);
      expect(sent(2).variables.revisionType).toBe('PUBLIC');
      // The next workflow step passes each listed policy to publishPolicy.
      for (const policy of result.policiesToPublish) {
        expect(Cato.actions.publishPolicy.input.parse({ policy })).toEqual({ policy });
      }
      expect(sent(3).query).toContain('wanFirewall');
    });

    it('lists a policy whose rule has the address only in the working copy', async () => {
      post.mockResolvedValueOnce(
        policyRead('internetFirewall', [fwRule('if-1', ['10.0.0.1', '192.0.2.10'])])
      );
      post.mockResolvedValueOnce(policyRead('wanFirewall', [fwRule('wan-1', ['10.0.0.1'])]));
      post.mockResolvedValueOnce(policyRead('internetFirewall', [fwRule('if-1', ['10.0.0.1'])]));
      post.mockResolvedValueOnce(updated('wanFirewall'));
      await expect(run('isolateHost', isolation)).resolves.toMatchObject({
        outcome: 'applied',
        internetFirewall: { outcome: 'alreadyInState' },
        wanFirewall: { outcome: 'applied' },
        publishRequired: true,
        policiesToPublish: ['internetFirewall', 'wanFirewall'],
      });
      expect(post).toHaveBeenCalledTimes(4);
    });

    it('reports a partial result when the WAN write fails after the Internet write', async () => {
      post.mockResolvedValueOnce(policyRead('internetFirewall', [fwRule('if-1', ['10.0.0.1'])]));
      post.mockResolvedValueOnce(policyRead('wanFirewall', [fwRule('wan-1', ['10.0.0.1'])]));
      post.mockResolvedValueOnce(updated('internetFirewall'));
      post.mockResolvedValueOnce(gqlError('Access denied', 'Code116'));
      await expect(run('isolateHost', isolation)).rejects.toThrow(
        'isolateHost: partial result: internetFirewall rule if-1 applied; wanFirewall rule wan-1 failed: isolateHost: Access denied (Code116). Run isolateHost again to finish or releaseHost to reverse, then publish internetFirewall with publishPolicy.'
      );
    });

    it('changes nothing on a repeat call when both rules already have the address', async () => {
      post.mockResolvedValueOnce(policyRead('internetFirewall', [fwRule('if-1', ['192.0.2.10'])]));
      post.mockResolvedValueOnce(policyRead('wanFirewall', [fwRule('wan-1', ['192.0.2.10'])]));
      post.mockResolvedValueOnce(policyRead('internetFirewall', [fwRule('if-1', ['192.0.2.10'])]));
      post.mockResolvedValueOnce(policyRead('wanFirewall', [fwRule('wan-1', ['192.0.2.10'])]));
      await expect(run('isolateHost', isolation)).resolves.toMatchObject({
        outcome: 'alreadyInState',
        publishRequired: false,
        policiesToPublish: [],
      });
      expect(post).toHaveBeenCalledTimes(4);
    });

    it('writes nothing when reading the WAN rule fails', async () => {
      post.mockResolvedValueOnce(policyRead('internetFirewall', [fwRule('if-1', ['10.0.0.1'])]));
      post.mockResolvedValueOnce(gqlError('Access denied', 'Code116', { policy: null }));
      await expect(run('isolateHost', isolation)).rejects.toThrow(
        'isolateHost: Access denied (Code116)'
      );
      expect(post).toHaveBeenCalledTimes(2);
    });

    it('reads both rules and writes neither when the WAN rule is not a BLOCK rule', async () => {
      post.mockResolvedValueOnce(policyRead('internetFirewall', [fwRule('if-1', ['10.0.0.1'])]));
      post.mockResolvedValueOnce(
        policyRead('wanFirewall', [{ ...fwRule('wan-1', ['10.0.0.1']), action: 'ALLOW' }])
      );
      await expect(run('isolateHost', isolation)).rejects.toThrow(
        'isolateHost: rule wan-1 in wanFirewall has action ALLOW; only a BLOCK rule can be used for containment'
      );
      expect(post).toHaveBeenCalledTimes(2);
    });
  });

  describe('releaseHost', () => {
    it('refuses before any write when the address is the last entry on the WAN rule', async () => {
      post.mockResolvedValueOnce(
        policyRead('internetFirewall', [fwRule('if-1', ['10.0.0.1', '192.0.2.10'])])
      );
      post.mockResolvedValueOnce(policyRead('wanFirewall', [fwIpsOnly('wan-1', ['192.0.2.10'])]));
      await expect(run('releaseHost', isolation)).rejects.toThrow(
        'releaseHost: 192.0.2.10 is the last source on wanFirewall rule wan-1; an empty source would block every source. Keep a placeholder IP on the rule'
      );
      expect(post).toHaveBeenCalledTimes(2);
    });

    it('succeeds without a write when neither rule has the address', async () => {
      post.mockResolvedValueOnce(policyRead('internetFirewall', [fwRule('if-1', ['10.0.0.1'])]));
      post.mockResolvedValueOnce(policyRead('wanFirewall', [fwRule('wan-1', ['10.0.0.1'])]));
      post.mockResolvedValueOnce(policyRead('internetFirewall', [fwRule('if-1', ['10.0.0.1'])]));
      post.mockResolvedValueOnce(policyRead('wanFirewall', [fwRule('wan-1', ['10.0.0.1'])]));
      await expect(run('releaseHost', isolation)).resolves.toMatchObject({
        outcome: 'alreadyInState',
        internetFirewall: { outcome: 'alreadyInState' },
        wanFirewall: { outcome: 'alreadyInState' },
        publishRequired: false,
        policiesToPublish: [],
      });
      expect(post).toHaveBeenCalledTimes(4);
    });

    it('refuses before any write when a rule has an empty source in the working copy', async () => {
      post.mockResolvedValueOnce(
        policyRead('internetFirewall', [fwRule('if-1', ['10.0.0.1', '192.0.2.10'])])
      );
      post.mockResolvedValueOnce(policyRead('wanFirewall', [fwIpsOnly('wan-1', [])]));
      post.mockResolvedValueOnce(policyRead('wanFirewall', [fwIpsOnly('wan-1', ['192.0.2.10'])]));
      await expect(run('releaseHost', isolation)).rejects.toThrow(
        'releaseHost: rule wan-1 in wanFirewall has an empty source in the unpublished working copy; publishing it would block every source. Restore a source entry before publishing.'
      );
      expect(post).toHaveBeenCalledTimes(3);
      for (const [, body] of post.mock.calls) {
        expect(body.query).not.toContain('updateRule');
      }
    });

    it('refuses before any write when the Internet rule is not a BLOCK rule', async () => {
      post.mockResolvedValueOnce(
        policyRead('internetFirewall', [
          { ...fwRule('if-1', ['10.0.0.1', '192.0.2.10']), action: 'ALLOW' },
        ])
      );
      await expect(run('releaseHost', isolation)).rejects.toThrow(
        'releaseHost: rule if-1 in internetFirewall has action ALLOW; only a BLOCK rule can be used for containment'
      );
      expect(post).toHaveBeenCalledTimes(1);
    });

    it('reports a partial result when the WAN write fails after the Internet write', async () => {
      post.mockResolvedValueOnce(
        policyRead('internetFirewall', [fwRule('if-1', ['10.0.0.1', '192.0.2.10'])])
      );
      post.mockResolvedValueOnce(
        policyRead('wanFirewall', [fwRule('wan-1', ['10.0.0.1', '192.0.2.10'])])
      );
      post.mockResolvedValueOnce(updated('internetFirewall'));
      post.mockResolvedValueOnce(
        updated('wanFirewall', 'FAILURE', [
          { errorCode: 'ruleLocked', errorMessage: 'Rule is locked' },
        ])
      );
      await expect(run('releaseHost', isolation)).rejects.toThrow(
        'releaseHost: partial result: internetFirewall rule if-1 applied; wanFirewall rule wan-1 failed: releaseHost: ruleLocked: Rule is locked. Run releaseHost again to finish or isolateHost to reverse, then publish internetFirewall with publishPolicy.'
      );
    });
  });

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
});

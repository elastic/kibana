/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildAgentContext } from './build_agent_context';
import {
  buildAgentAlertsQuery,
  buildAgentContextQuery,
  buildAgentInventoryQuery,
  buildSignedInAsQuery,
  buildUsersWithEmailQuery,
} from './agent_queries';
import {
  buildDescendantProcessesQuery,
  buildOtelEventsQuery,
  buildOwnProcessesQuery,
  buildProcessSideEffectsQuery,
} from './activity_queries';
import { toAgentAlert, toAgentRow, toRelatedEntity } from './parse_rows';
import type { AgentRow, RelatedEntity } from '../types';
import {
  getToolShellCommand,
  normaliseToolCommand,
  parseAgentId,
  parseAgentVersion,
} from '../utils';

const identity = {
  entityId: 'ai_agent:claude_code@host-1@ec2-user',
  agentName: 'claude_code',
  hostId: 'host-1',
  userName: 'ec2-user',
};

const agent: AgentRow = {
  ...identity,
  watchlistIds: [],
  accountEmails: [],
  accountIds: [],
  dependsOnIds: ['host:host-1'],
  dataSources: [],
};

/** One person's Claude, whose account is the user row `user:alex@example.com@claude_code`. */
const accountAgent: AgentRow = {
  entityId: 'ai_agent:alex@example.com@claude_code',
  agentName: 'claude_code',
  hostId: '',
  userName: '',
  isAccountRow: true,
  watchlistIds: [],
  accountEmails: ['alex@example.com'],
  accountIds: ['user:alex@example.com@claude_code'],
  dependsOnIds: [],
  dataSources: [],
};
const accountIdentity = { ...accountAgent, isAccountRow: true };

const row = (
  overrides: Partial<RelatedEntity> & Pick<RelatedEntity, 'entityId' | 'engineType'>
) => ({
  watchlistIds: [],
  resolvedTo: [],
  accountIds: [],
  ownsInferredIds: [],
  ...overrides,
});

describe('buildAgentContext', () => {
  const host = row({ entityId: 'host:host-1', engineType: 'host', hostId: 'host-1' });
  const localUser = row({
    entityId: 'user:ec2-user@host-1@local',
    engineType: 'user',
    namespace: 'local',
    ownsInferredIds: [identity.entityId],
  });
  const okta = row({
    entityId: 'user:alex@example.com@okta',
    engineType: 'user',
    namespace: 'okta',
    email: 'alex@example.com',
    fullName: 'Alex Doe',
    watchlistIds: ['departing-employees'],
    groupRiskScore: 41,
    groupRiskLevel: 'Moderate',
  });
  const account = row({
    entityId: 'user:alex@example.com@claude_code',
    engineType: 'user',
    namespace: 'claude_code',
    email: 'alex@example.com',
    resolvedTo: ['user:alex@example.com@okta'],
    riskScore: 41,
  });
  const sameHostAgent = row({
    entityId: 'ai_agent:cursor@host-1@ec2-user',
    engineType: 'ai_agent',
    hostId: 'host-1',
  });
  const sameAccountAgent = row({
    entityId: 'ai_agent:alex@example.com@cursor',
    engineType: 'ai_agent',
    accountIds: ['user:alex@example.com@cursor'],
  });
  const cursorAccount = row({
    entityId: 'user:alex@example.com@cursor',
    engineType: 'user',
    namespace: 'cursor',
    resolvedTo: ['user:alex@example.com@okta'],
  });

  it("follows the account row to the person the store linked it to, and gives the person's group risk", () => {
    const context = buildAgentContext({
      identity: accountIdentity,
      agent: accountAgent,
      related: [account, okta, cursorAccount, sameAccountAgent],
      signedInAs: 'alex@example.com',
    });

    expect(context.people).toHaveLength(1);
    expect(context.people[0].accountRow?.entityId).toBe('user:alex@example.com@claude_code');
    expect(context.people[0].primary?.entityId).toBe('user:alex@example.com@okta');
    expect(context.people[0].primary?.groupRiskScore).toBe(41);
    expect(context.people[0].watchlistIds).toEqual(['departing-employees']);
    // Another tool of the same person is found through the store's group, not an email.
    expect(context.otherInstallsOnAccount.map((r) => r.entityId)).toEqual([
      sameAccountAgent.entityId,
    ]);
  });

  it('has no person for an account row nothing is linked to', () => {
    const context = buildAgentContext({
      identity: accountIdentity,
      agent: accountAgent,
      related: [{ ...account, resolvedTo: [] }],
    });
    expect(context.people[0]).toEqual(
      expect.objectContaining({ email: 'alex@example.com', primary: undefined })
    );
    expect(context.people[0].accountRow?.entityId).toBe(account.entityId);
  });

  it('takes an account row other rows resolve to as the person itself', () => {
    const target = { ...account, resolvedTo: [], groupRiskScore: 30 };
    const context = buildAgentContext({
      identity: accountIdentity,
      agent: accountAgent,
      related: [target],
    });
    expect(context.people[0].primary?.entityId).toBe(account.entityId);
  });

  it('shows the email and no person where the store has no row for the account, and never matches one by email', () => {
    // A user row with the same email exists, and it must not be picked up.
    const context = buildAgentContext({
      identity: accountIdentity,
      agent: accountAgent,
      related: [okta],
    });
    expect(context.people).toEqual([
      expect.objectContaining({
        email: 'alex@example.com',
        accountId: 'user:alex@example.com@claude_code',
        accountRow: undefined,
        primary: undefined,
        rows: [],
      }),
    ]);
  });

  it('finds the host and the OS user of an install, which has no account', () => {
    const context = buildAgentContext({
      identity,
      agent,
      related: [host, localUser, sameHostAgent],
      signedInAs: 'alex@example.com',
      signedInAt: '2026-11-26T10:00:00.000Z',
    });
    expect(context.host?.entityId).toBe('host:host-1');
    expect(context.runsAs?.entityId).toBe('user:ec2-user@host-1@local');
    expect(context.people).toEqual([]);
    expect(context.signedInAt).toBe('2026-11-26T10:00:00.000Z');
    expect(context.otherAgentsOnHost.map((r) => r.entityId)).toEqual([sameHostAgent.entityId]);
  });

  it('drops the sign-in time when no account email came with it', () => {
    const context = buildAgentContext({
      identity,
      agent,
      related: [],
      signedInAt: '2026-11-26T10:00:00.000Z',
    });
    expect(context.signedInAt).toBeUndefined();
  });

  it('falls back to the local user ID when owns_inferred is not written', () => {
    const context = buildAgentContext({
      identity,
      agent,
      related: [{ ...localUser, ownsInferredIds: [] }],
    });
    expect(context.runsAs?.entityId).toBe('user:ec2-user@host-1@local');
  });
});

describe('row readers', () => {
  it('reads an agent row and parses its version', () => {
    expect(
      toAgentRow({
        'entity.id': identity.entityId,
        'process.executable':
          '/home/ec2-user/.local/share/cursor-agent/versions/2026.11.22-e9042b2/node',
        'entity.risk.calculated_level': null,
      })
    ).toMatchObject({
      agentName: 'claude_code',
      hostId: 'host-1',
      userName: 'ec2-user',
      version: '2026.11.22-e9042b2',
      accountEmails: [],
      riskLevel: undefined,
    });
  });

  it("reads the account an agent names, and its email from the row's user.email", () => {
    expect(
      toAgentRow({
        'entity.id': 'ai_agent:alex@example.com@claude_code',
        'process.ai_agent.name': 'claude_code',
        'user.email': 'Alex@Example.com',
        'entity.relationships.acts_on_behalf_of.ids': ['user:alex@example.com@claude_code'],
      })
    ).toMatchObject({
      accountEmails: ['Alex@Example.com'],
      accountIds: ['user:alex@example.com@claude_code'],
    });
  });

  it('reads the group risk the store keeps on a resolution target', () => {
    expect(
      toRelatedEntity({
        'entity.id': 'user:a@x@okta',
        'entity.EngineMetadata.Type': 'user',
        'entity.relationships.resolution.risk.calculated_score_norm': 39.1,
        'entity.relationships.resolution.risk.calculated_level': 'Moderate',
      })
    ).toMatchObject({ groupRiskScore: 39.1, groupRiskLevel: 'Moderate' });
  });

  it('marks alert rows whose source document is tagged poc-mock', () => {
    const alert = { _id: '1', _index: '.alerts', '@timestamp': '2026-11-26T10:00:00.000Z' };
    expect(toAgentAlert({ ...alert, tags: ['other', 'poc-mock'] })?.isMock).toBe(true);
    expect(toAgentAlert({ ...alert, tags: ['other'] })?.isMock).toBe(false);
  });

  it('reads MFA from the entity row', () => {
    expect(
      toRelatedEntity({
        'entity.id': 'user:a@x@okta',
        'entity.EngineMetadata.Type': 'user',
        'entity.attributes.mfa_enabled': 'false',
      })?.mfaEnabled
    ).toBe(false);
  });

  it('skips rows without an ID', () => {
    expect(toRelatedEntity({ 'entity.EngineMetadata.Type': 'user' })).toBeUndefined();
  });
});

describe('utils', () => {
  it('parses the install ID, keeping any @ in the OS user', () => {
    expect(parseAgentId(identity.entityId)).toEqual(identity);
    expect(parseAgentId('ai_agent:cursor@h@a@b')?.userName).toBe('a@b');
    expect(parseAgentId('host:h')).toBeUndefined();
  });

  it('parses versions from native installs only', () => {
    expect(parseAgentVersion('/home/u/.local/share/claude/versions/2.1.332')).toBe('2.1.332');
    expect(parseAgentVersion('/opt/homebrew/Caskroom/claude-code/2.1.332/claude')).toBe('2.1.332');
    expect(
      parseAgentVersion('/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js')
    ).toBeUndefined();
    expect(parseAgentVersion(undefined)).toBeUndefined();
  });
});

describe('getToolShellCommand', () => {
  it('reads the command a Claude Code tool shell evaluates, unescaping quotes', () => {
    const wrap = (command: string) =>
      `/bin/bash -c source /home/u/.claude/shell-snapshots/snapshot-bash-1.sh 2>/dev/null || true && eval '${command}' < /dev/null && pwd -P >| /tmp/claude-1-cwd`;
    expect(getToolShellCommand(wrap('git status'))).toBe('git status');
    expect(getToolShellCommand(wrap("echo '\\''hi'\\''"))).toBe("echo 'hi'");
    expect(getToolShellCommand("bash -c eval 'git status'")).toBeUndefined();
    expect(getToolShellCommand(undefined)).toBeUndefined();
  });

  it('reads both escapes for single quotes and the wrapper with no stdin redirect', () => {
    const shell = '/bin/bash -c source /home/u/.claude/shell-snapshots/snapshot-bash-1.sh';
    expect(
      getToolShellCommand(
        `${shell} && eval 'find . -not -path '"'"'*/node_modules/*'"'"'' < /dev/null && pwd -P >| /tmp/c`
      )
    ).toBe("find . -not -path '*/node_modules/*'");
    expect(
      getToolShellCommand(
        `${shell} && eval 'git commit -m "first line\n\nsecond line"' && pwd -P >| /tmp/c`
      )
    ).toBe('git commit -m "first line\n\nsecond line"');
  });
});

describe('normaliseToolCommand', () => {
  it('drops the leading cd that Claude Code leaves out when it runs the command', () => {
    expect(normaliseToolCommand('cd /srv/app && python3 app.py')).toBe('python3 app.py');
    expect(normaliseToolCommand('cd "/srv/my app" && make test')).toBe('make test');
    expect(normaliseToolCommand('  python3 app.py ')).toBe('python3 app.py');
    expect(normaliseToolCommand('cd /srv/app')).toBe('cd /srv/app');
  });
});

describe('queries', () => {
  it('reads unmapped fields as null and filters agent rows by type', () => {
    const query = buildAgentInventoryQuery('default');
    expect(query).toContain('SET unmapped_fields="nullify";');
    expect(query).toContain('entity.EngineMetadata.Type == "ai_agent"');
  });

  it('matches multi-valued account fields with MV_CONTAINS and escapes values', () => {
    const query = buildAgentContextQuery({
      spaceId: 'default',
      identity,
      accountIds: ['user:a"b@x@claude_code'],
      dependsOnIds: [],
    });
    expect(query).toContain(
      'MV_CONTAINS(entity.relationships.acts_on_behalf_of.ids, "user:a\\"b@x@claude_code")'
    );
    expect(query).toContain('"user:ec2-user@host-1@local"');
  });

  it('compares no email when it reads an agent context', () => {
    const query = buildAgentContextQuery({
      spaceId: 'default',
      identity: accountIdentity,
      accountIds: ['user:alex@example.com@claude_code'],
      dependsOnIds: [],
    });
    // The conditions, before the columns it keeps: none compares an email.
    expect(query.split('| KEEP')[0]).not.toMatch(/user\.email|raw_identifiers/);
  });

  it('reads the users with an email case-insensitively, in one query on the store user rows', () => {
    const query = buildUsersWithEmailQuery('default', 'Alex@Example.COM');
    expect(query).toContain('entity.EngineMetadata.Type == "user"');
    expect(query).toContain('TO_LOWER(user.email)');
    expect(query).toContain('MV_CONTAINS(email_lower, "alex@example.com")');
  });

  it('ties OTel to Defend by session through the ECS field with the Claude fallback', () => {
    const query = buildOtelEventsQuery('gen-demo', { sessionIds: ['s1'] });
    expect(query).toContain('COALESCE(gen_ai.conversation.id, claude_code.events.session.id)');
    expect(query).toContain('claude_code.events.prompt_text');
  });

  it('reads source data streams in the space namespace only', () => {
    const from = '2026-11-26T00:00:00.000Z';
    const sources = (query: string) => query.split('\n').find((line) => line.startsWith('FROM '));
    expect(sources(buildOwnProcessesQuery('gen-demo', identity, from))).toBe(
      'FROM logs-endpoint*.events.process-gen-demo METADATA _id, _index'
    );
    expect(sources(buildDescendantProcessesQuery('gen-demo', identity, from))).toBe(
      'FROM logs-endpoint*.events.process-gen-demo METADATA _id, _index'
    );
    expect(sources(buildProcessSideEffectsQuery('gen-demo', identity, from))).toBe(
      'FROM logs-endpoint*.events.file-gen-demo, logs-endpoint*.events.network-gen-demo'
    );
    expect(sources(buildSignedInAsQuery('gen-demo', identity))).toBe(
      'FROM logs-endpoint*.events.process-gen-demo'
    );
    expect(sources(buildOtelEventsQuery('gen-demo', { sessionIds: ['s1'] }))).toBe(
      'FROM logs-claude_code.events*-gen-demo'
    );
  });

  it('keeps tags on alert reads so generated values can be labelled', () => {
    expect(buildAgentAlertsQuery('gen-demo', identity.entityId)).toMatch(/KEEP[^|]*\btags\b/);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getAgentGroup } from './agent_group';

describe('getAgentGroup', () => {
  it('groups a hosted agent by the vendor agent ID, whoever asked', () => {
    expect(
      getAgentGroup({
        toolName: 'agent_builder',
        agentId: 'agent-1',
        requesterEmail: 'a@example.org',
      })
    ).toEqual({ key: 'hosted|agent_builder|agent-1', kind: 'hosted' });
  });

  it('groups a local tool by the tool and the account, ignoring the case of the address', () => {
    const first = getAgentGroup({
      toolName: 'claude_code',
      requesterEmail: 'Avery.Quinn@Example.org',
      hostId: 'h1',
    });
    const second = getAgentGroup({
      toolName: 'claude_code',
      requesterEmail: 'avery.quinn@example.org',
      hostId: 'h2',
    });
    expect(first).toEqual({ key: 'account|claude_code|avery.quinn@example.org', kind: 'account' });
    expect(second).toEqual(first);
  });

  it('keeps two tools of one account apart', () => {
    expect(getAgentGroup({ toolName: 'cursor', requesterEmail: 'a@example.org' })?.key).not.toEqual(
      getAgentGroup({ toolName: 'claude_code', requesterEmail: 'a@example.org' })?.key
    );
  });

  it('groups a tool with no account by the tool, the machine and the OS user', () => {
    expect(getAgentGroup({ toolName: 'claude_code', hostId: 'h1', userName: 'ec2-user' })).toEqual({
      key: 'install|claude_code|h1|ec2-user',
      kind: 'install',
    });
  });

  it('leaves a session no source tied to anything without a grouping', () => {
    expect(getAgentGroup({ toolName: 'claude_code' })).toBeUndefined();
  });
});

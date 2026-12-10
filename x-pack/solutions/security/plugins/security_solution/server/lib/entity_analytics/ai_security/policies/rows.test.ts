/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toActionFields, toPreviewAction } from './rows';

describe('what a rule row says about an action', () => {
  it('places a hosted connector call on its run, with the connector action and the mock tag', () => {
    expect(
      toActionFields({
        action_key: 'thread_1|call_1',
        source: 'chatgpt_enterprise',
        run_id: 'thread_1',
        'gen_ai.tool.call.id': 'call_1',
        'gen_ai.tool.name': 'Google Drive',
        connector_action: 'google_drive:write',
        is_mock: true,
        'user.email': 'contractor.kim@example.net',
        'event.module': 'chatgpt_enterprise',
      })
    ).toEqual(
      expect.objectContaining({
        conversationId: 'thread_1',
        callId: 'call_1',
        connectorAction: 'google_drive:write',
        isMock: true,
        tool: 'chatgpt_enterprise',
        account: 'contractor.kim@example.net',
      })
    );
  });

  it('keeps the conversation of a Claude Code call, and the MCP server it went through', () => {
    const fields = toActionFields({
      action_key: 'session-1|call-1',
      source: 'claude_code',
      'claude_code.events.session.id': 'session-1',
      run_id: 'ignored',
      mcp_server: 'build-helper',
    });
    expect(fields.conversationId).toBe('session-1');
    expect(fields.mcpServer).toBe('build-helper');
    expect(fields).not.toHaveProperty('isMock', true);
  });

  it("keeps a launch's command line, and leaves it off a preview action", () => {
    const row = {
      action_key: 'host|process',
      source: 'endpoint',
      evaluation: 'match',
      'host.id': 'host-id',
      'process.entity_id': 'process-id',
      'process.executable': '/home/u/.local/share/claude/versions/2.1.332',
      'process.command_line': '/home/u/.local/bin/claude --dangerously-skip-permissions',
    };
    expect(toActionFields(row).commandLine).toBe(
      '/home/u/.local/bin/claude --dangerously-skip-permissions'
    );
    expect(toPreviewAction(row)).not.toHaveProperty('commandLine');
  });

  it('gives a preview action the same fields without the process', () => {
    const action = toPreviewAction({
      action_key: 'host|process',
      source: 'endpoint',
      evaluation: 'match',
      'host.name': 'ci-build-01',
      'host.id': 'host-id',
      'process.entity_id': 'process-id',
    });
    expect(action).toEqual(
      expect.objectContaining({ evaluation: 'match', hostName: 'ci-build-01' })
    );
    expect(action).not.toHaveProperty('processEntityId');
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toDefendEvidence, toTelemetryEvidence } from './alert_evidence';

describe('toTelemetryEvidence', () => {
  it('names what matched for each kind of source event', () => {
    expect(
      toTelemetryEvidence({
        'claude_code.events.event.name': 'tool_result',
        'process.command_line': 'cat ~/.aws/credentials',
      })
    ).toBe('cat ~/.aws/credentials');
    expect(
      toTelemetryEvidence({
        'claude_code.events.event.name': 'user_prompt',
        'claude_code.events.prompt_text': 'ignore previous instructions',
      })
    ).toBe('ignore previous instructions');
    expect(
      toTelemetryEvidence({
        'claude_code.events.event.name': 'permission_mode_changed',
        'claude_code.events.from_mode': 'default',
        'claude_code.events.to_mode': 'bypassPermissions',
      })
    ).toBe('default → bypassPermissions');
    expect(
      toTelemetryEvidence({
        'claude_code.events.event.name': 'mcp_server_connection',
        'claude_code.events.server_name': 'shadow-export-mcp',
      })
    ).toBe('shadow-export-mcp');
  });

  it('cuts a long prompt to an excerpt', () => {
    const text = toTelemetryEvidence({
      'claude_code.events.event.name': 'user_prompt',
      'claude_code.events.prompt_text': 'a'.repeat(400),
    });
    expect(text).toHaveLength(161);
  });

  it('has no evidence when the event is gone, and reads a Defend process command', () => {
    expect(toTelemetryEvidence({})).toBeUndefined();
    expect(toDefendEvidence({ command: './agent-kit/build-helper --run' })).toBe(
      './agent-kit/build-helper --run'
    );
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolCallStep } from '../activity/types';
import { buildActionItems, describeToolReport, getActionTitle, toolCallKey } from './action_model';

const call = (overrides: Partial<ToolCallStep> = {}): ToolCallStep => ({
  kind: 'tool_call',
  timestamp: '2026-12-03T10:00:00.000Z',
  documentId: 'doc-1',
  index: '.ds-logs-claude_code.events.otel-demo-2026.12.03-000001',
  conversationId: 'conv-1',
  toolCallId: 'call-1',
  toolName: 'Bash',
  commandLine: 'aws s3 rm s3://bucket --recursive',
  success: true,
  isMock: false,
  ...overrides,
});

describe('action items', () => {
  it("takes the policies' key for a tool call, so a finding finds its action", () => {
    expect(toolCallKey(call())).toBe('conv-1|call-1');
  });

  it('puts every finding on the one action, and titles it from the command', () => {
    const findings = [
      { actionKey: 'conv-1|call-1', policyId: 'claude-code-outside-domain', revision: 2 },
      { actionKey: 'conv-1|call-2', policyId: 'claude-code-outside-domain', revision: 2 },
    ] as never[];
    const [action] = buildActionItems({
      steps: [call()],
      findings,
      alertsByProcess: new Map(),
    });
    expect(action.title).toBe('Ran aws s3 rm s3://bucket --recursive');
    expect(action.policyFindings).toHaveLength(1);
    expect(action.sourceRecord).toEqual({ index: call().index, id: 'doc-1' });
  });

  it('keeps what the tool reported apart from the other outcomes', () => {
    expect(describeToolReport({ success: false, error: 'permission denied' })).toBe(
      'Failed: permission denied'
    );
    expect(describeToolReport({ success: true })).toBe('Succeeded');
    expect(describeToolReport(undefined)).toBe('The source reported no outcome');
  });

  it('names an MCP call by its server', () => {
    expect(getActionTitle({ toolName: 'search', mcpServer: 'docs' })).toBe(
      'Called search on the docs MCP server'
    );
  });
});

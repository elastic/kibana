/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ProcessStep, ToolCallStep } from '../activity/types';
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
    expect(action.title).toBe('Requested aws s3 rm s3://bucket --recursive');
    expect(action.policyFindings).toHaveLength(1);
    expect(action.sourceRecord).toEqual({ index: call().index, id: 'doc-1' });
  });

  it('says a command ran when a matching process was observed', () => {
    const requested = call({ commandLine: 'ls reports' });
    const observed: ProcessStep = {
      kind: 'process',
      timestamp: requested.timestamp,
      isAgentProcess: false,
      isSetup: false,
      process: {
        timestamp: requested.timestamp,
        entityId: 'process-1',
        commandLine: requested.commandLine,
        ancestry: [],
        unorderedArgs: [],
        isDescendant: true,
        hasExec: true,
      },
    };
    const [action] = buildActionItems({
      steps: [requested, observed],
      findings: [],
      alertsByProcess: new Map(),
    });
    expect(action.title).toBe('Ran ls reports');
  });

  describe('the launch of an AI tool', () => {
    const launch = (overrides: Partial<ProcessStep> = {}): ProcessStep => ({
      kind: 'process',
      timestamp: '2026-12-03T09:00:00.000Z',
      isAgentProcess: true,
      isSetup: false,
      process: {
        timestamp: '2026-12-03T09:00:00.000Z',
        entityId: 'proc-1',
        name: 'cursor',
        commandLine: '/Applications/Cursor.app/Contents/MacOS/Cursor',
        documentId: 'process-doc-1',
        index: '.ds-logs-endpoint.events.process-default-2026.12.03-000001',
        ancestry: [],
        unorderedArgs: [],
        isDescendant: false,
        hasExec: true,
      },
      ...overrides,
    });
    const finding = {
      actionKey: 'host-1|proc-1',
      policyId: 'tool-not-approved',
      revision: 2,
      tool: 'cursor',
    } as never;

    it('is an action when a finding is keyed to it, titled as a launch, carrying the finding', () => {
      const [action] = buildActionItems({
        steps: [launch()],
        hostId: 'host-1',
        findings: [finding],
        alertsByProcess: new Map(),
      });
      expect(action).toMatchObject({
        key: 'host-1|proc-1',
        kind: 'process',
        title: 'Launched Cursor',
        isLaunch: true,
        processEvent: { id: 'process-doc-1', entityId: 'proc-1', inferred: false },
      });
      expect(action.policyFindings).toHaveLength(1);
    });

    it("names the launch's process by the program of its command line, not by a version as its own name", () => {
      const base = launch();
      const [action] = buildActionItems({
        steps: [
          {
            ...base,
            process: {
              ...base.process,
              name: '2.1.332',
              commandLine: 'claude -p Triage the next issue',
            },
          },
        ],
        hostId: 'host-1',
        findings: [finding],
        alertsByProcess: new Map(),
      });
      expect(action.processEvent?.name).toBe('claude');
    });

    it('is not an action when no finding is keyed to it', () => {
      expect(
        buildActionItems({
          steps: [launch()],
          hostId: 'host-1',
          findings: [{ ...(finding as object), actionKey: 'host-2|proc-1' } as never],
          alertsByProcess: new Map(),
        })
      ).toEqual([]);
    });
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

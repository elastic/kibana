/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PolicyFinding } from '../../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type { RunAlertRecord } from '../../activity/types';
import type { SessionRecord } from '../../sessions/session_records';
import type { ActionItem } from '../action_model';
import { buildSessionGraph, focusSessionGraph, getActionNodeId } from './build_session_graph';

const start = '2026-12-04T09:00:00.000Z';
const conversation: SessionRecord = {
  id: 'conversation-1',
  vendorSessionId: 'conversation-1',
  kind: 'conversation',
  agentName: 'claude_code',
  sources: ['claude_code', 'endpoint'],
  start,
  requesterEmail: 'avery.quinn@example.org',
  hostName: 'build-01',
  userName: 'builder',
  processEntityId: 'launch-1',
};

const call: ActionItem = {
  key: 'conversation-1|call-1',
  kind: 'tool_call',
  title: 'Ran build-helper',
  time: start,
  toolName: 'Bash',
  sourceRecord: { index: 'logs-claude-code', id: 'call-1' },
  processEvent: {
    index: 'logs-endpoint',
    id: 'process-doc-1',
    entityId: 'process-1',
    inferred: true,
    name: 'build-helper',
  },
  policyFindings: [],
  alerts: [],
  isMock: false,
};

const connections = (graph: ReturnType<typeof buildSessionGraph>) =>
  graph.edges.map(({ source, target }) => [source, target]);

describe('buildSessionGraph', () => {
  it('connects a Claude Code conversation to its recorded launch, context and call', () => {
    const person = { entityId: 'person-1', name: 'Avery Quinn', emails: [] };
    const graph = buildSessionGraph({ session: conversation, actions: [call], person });
    expect(graph.nodes.find(({ id }) => id === 'account')?.label).toContain(
      'authentication unverified'
    );
    expect(graph.nodes.find(({ id }) => id === 'person')?.label).toBe(person.name);
    expect(connections(graph)).toEqual(
      expect.arrayContaining([
        ['account', 'session'],
        ['account', 'resolution'],
        ['resolution', 'person'],
        ['session', 'launch'],
        ['launch', 'host'],
        ['launch', 'local'],
        ['session', getActionNodeId(call.key)],
      ])
    );
  });

  it('labels the process match as inferred and keeps each node’s exact document', () => {
    const graph = buildSessionGraph({ session: conversation, actions: [call] });
    const inferredNode = `inferred-process:${call.key}`;
    const relationship = `command-match:${call.key}`;
    expect(graph.nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: inferredNode, label: 'Inferred process · build-helper' }),
        expect.objectContaining({ id: relationship, label: 'Matched by command text' }),
      ])
    );
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: getActionNodeId(call.key),
          target: relationship,
          type: 'dashed',
        }),
        expect.objectContaining({ source: relationship, target: inferredNode, type: 'dashed' }),
      ])
    );
    expect(graph.actionsByNodeId.get(getActionNodeId(call.key))?.record).toBe(call.sourceRecord);
    expect(graph.actionsByNodeId.get(inferredNode)).toEqual({
      action: call,
      record: call.processEvent,
    });
  });

  it('puts two matching findings and a Security alert on one action node', () => {
    const action = {
      ...call,
      policyFindings: [
        {
          actionKey: call.key,
          policyId: 'claude-code-outside-domain',
          stillMatches: true,
        } as PolicyFinding,
        { actionKey: call.key, policyId: 'tool-not-approved', stillMatches: true } as PolicyFinding,
      ],
      alerts: [{ id: 'alert-1' } as RunAlertRecord],
    };
    const graph = buildSessionGraph({ session: conversation, actions: [action] });
    expect(graph.nodes.filter(({ id }) => id === getActionNodeId(call.key))).toEqual([
      expect.objectContaining({ label: '2 findings · Ran build-helper', uniqueAlertsCount: 1 }),
    ]);
    expect(graph.actionsByNodeId.get(getActionNodeId(call.key))?.action).toBe(action);
  });

  it('draws a Defend-only launch once, with no conversation or requester', () => {
    const session: SessionRecord = {
      id: 'launch-1',
      kind: 'endpoint_launch',
      agentName: 'cursor',
      sources: ['endpoint'],
      start,
      hostName: 'workstation-1',
      userName: 'developer',
      processEntityId: 'launch-1',
    };
    const action: ActionItem = {
      key: 'host-1|launch-1',
      kind: 'process',
      title: 'Launched Cursor',
      time: start,
      policyFindings: [],
      alerts: [],
      isMock: false,
      isLaunch: true,
      processEvent: {
        index: 'logs-endpoint',
        id: 'launch-doc-1',
        entityId: 'launch-1',
        inferred: false,
      },
    };
    const graph = buildSessionGraph({ session, actions: [action] });
    expect(graph.nodes.map(({ id }) => id)).toEqual(['host', 'local', getActionNodeId(action.key)]);
    expect(connections(graph)).toEqual([
      [getActionNodeId(action.key), 'host'],
      [getActionNodeId(action.key), 'local'],
    ]);
    expect(graph.actionsByNodeId.get(getActionNodeId(action.key))?.record).toBe(
      action.processEvent
    );
  });

  it('ties additional launch actions to the recorded root, regardless of action order', () => {
    const root: ActionItem = {
      ...call,
      key: 'host-1|launch-1',
      kind: 'process',
      isLaunch: true,
      sourceRecord: undefined,
      processEvent: {
        index: 'logs-endpoint',
        id: 'spawn-1',
        entityId: 'launch-1',
        inferred: false,
      },
    };
    const next: ActionItem = {
      ...root,
      key: 'host-1|launch-2',
      processEvent: {
        index: 'logs-endpoint',
        id: 'spawn-2',
        entityId: 'launch-2',
        inferred: false,
      },
    };
    const graph = buildSessionGraph({ session: conversation, actions: [next, root] });
    expect(connections(graph)).toEqual(
      expect.arrayContaining([
        ['session', getActionNodeId(root.key)],
        [getActionNodeId(root.key), getActionNodeId(next.key)],
        [getActionNodeId(root.key), 'host'],
      ])
    );
    expect(graph.nodes.some(({ id }) => id === 'launch')).toBe(false);
  });

  it('fits the exact selected call and its one recorded neighbour even when another call used the same tool', () => {
    const next = { ...call, key: 'conversation-1|call-2' };
    const graph = buildSessionGraph({ session: conversation, actions: [call, next] });
    const nextNode = getActionNodeId(next.key);
    const focused = focusSessionGraph(graph, nextNode);

    expect(focused.nodes.map(({ id }) => id)).toEqual(['session', nextNode]);
    expect(focused.edges).toEqual([
      expect.objectContaining({ source: 'session', target: nextNode }),
    ]);
  });

  it('draws a Google ADK fixture’s authenticated requester, run, and summary tools without fabricating calls', () => {
    const session: SessionRecord = {
      id: 'adk-run-1',
      vendorSessionId: 'adk-run-1',
      kind: 'agent_run',
      agentName: 'google_adk',
      sources: ['google_adk'],
      start,
      requesterEmail: 'developer@example.org',
      requesterAuthenticated: true,
      runtimeAccount: 'runtime@example.org',
      creator: 'owner@example.org',
      toolNames: ['read_support_case', 'export_case_summary'],
      isMock: true,
    };
    const graph = buildSessionGraph({ session, actions: [] });
    expect(graph.nodes.map(({ id }) => id)).toEqual([
      'session',
      'account',
      'runtime-account',
      'creator',
      'reported-tool:read_support_case',
      'reported-tool:export_case_summary',
    ]);
    expect(graph.nodes.find(({ id }) => id === 'account')?.label).toContain(
      'Authenticated requester'
    );
    expect(graph.actionsByNodeId.size).toBe(0);
  });

  it('keeps the recorded account, host and actions when Entity Store is off', () => {
    const graph = buildSessionGraph({ session: conversation, actions: [call] });
    const ids = graph.nodes.map(({ id }) => id);
    expect(ids).toEqual(expect.arrayContaining(['account', 'host', getActionNodeId(call.key)]));
    expect(ids).not.toContain('person');
    expect(ids).not.toContain('resolution');
  });
});

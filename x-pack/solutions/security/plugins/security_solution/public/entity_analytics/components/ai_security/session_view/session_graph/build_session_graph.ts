/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  EdgeViewModel,
  EventNodeViewModel,
  NodeViewModel,
} from '@kbn/cloud-security-posture-graph';
import type { InventoryPerson } from '../../types';
import type { SessionRecord } from '../../sessions/session_records';
import { getAgentDisplayName } from '../../utils';
import type { ActionItem, RecordRef } from '../action_model';
import { getSessionKindTitle } from '../session_kind_labels';
import * as t from './translations';

export const getActionNodeId = (actionKey: string) => `action:${actionKey}`;

export interface SessionGraphAction {
  action: ActionItem;
  record?: RecordRef;
}

export interface SessionGraph {
  nodes: NodeViewModel[];
  edges: EdgeViewModel[];
  actionsByNodeId: ReadonlyMap<string, SessionGraphAction>;
}

const eventNode = (id: string, label: string): EventNodeViewModel => ({
  id,
  label,
  kind: 'event',
  color: 'primary',
});

/** Adapts the summary and inspector actions to the shared graph using only recorded relationships. */
export const buildSessionGraph = ({
  session,
  actions,
  person,
}: {
  session: SessionRecord;
  actions: readonly ActionItem[];
  person?: InventoryPerson;
}): SessionGraph => {
  const nodes: NodeViewModel[] = [];
  const edges: EdgeViewModel[] = [];
  const actionsByNodeId = new Map<string, SessionGraphAction>();
  const launchAction = session.processEntityId
    ? actions.find(
        ({ isLaunch, processEvent }) =>
          isLaunch && processEvent?.entityId === session.processEntityId
      )
    : undefined;
  const launchOnly = session.kind === 'endpoint_launch';
  const linkedLaunch = !launchOnly && Boolean(session.vendorSessionId && session.processEntityId);
  const launchId = launchAction ? getActionNodeId(launchAction.key) : 'launch';
  const sessionId = launchOnly ? launchId : 'session';
  const connect = (source: string, target: string, type: 'solid' | 'dashed' = 'solid') => {
    edges.push({ id: JSON.stringify([source, target]), source, target, color: 'subdued', type });
  };
  const labelNode = (id: string, label: string) => {
    nodes.push({ id, label, kind: 'relationship' });
  };

  if (!launchOnly || !launchAction) {
    labelNode(
      sessionId,
      t.SESSION(getSessionKindTitle(session.kind), getAgentDisplayName(session.agentName))
    );
  }
  if (linkedLaunch || (!launchOnly && launchAction)) {
    if (!launchAction) labelNode(launchId, t.LAUNCH);
    connect(sessionId, launchId);
  }
  if (session.requesterEmail) {
    labelNode('account', t.ACCOUNT(session.requesterEmail, session.requesterAuthenticated));
    connect('account', sessionId);
    if (person) {
      labelNode('resolution', t.RESOLVES_TO);
      nodes.push(eventNode('person', person.name));
      connect('account', 'resolution');
      connect('resolution', 'person');
    }
  }
  const runtimeId = linkedLaunch || launchAction ? launchId : sessionId;
  const host = session.hostName ?? session.hostId;
  if (host) {
    nodes.push(eventNode('host', t.MACHINE(host)));
    connect(runtimeId, 'host');
  }
  if (session.userName) {
    nodes.push(eventNode('local', t.LOCAL_ACCOUNT(session.userName)));
    connect(runtimeId, 'local');
  }
  if (session.runtimeAccount) {
    labelNode('runtime-account', t.RUNS_AS(session.runtimeAccount));
    connect(sessionId, 'runtime-account');
  }
  if (session.creator) {
    labelNode('creator', t.CREATOR(session.creator));
    connect('creator', sessionId);
  }

  const toolNamesWithCalls = new Set<string>();
  for (const action of actions) {
    const id = getActionNodeId(action.key);
    if (!actionsByNodeId.has(id)) {
      if (action.kind === 'tool_call' && action.toolName) toolNamesWithCalls.add(action.toolName);
      const count = action.policyFindings.filter(({ stillMatches }) => stillMatches).length;
      const label = count ? t.ACTION_WITH_FINDINGS(action.title, count) : action.title;
      nodes.push({ ...eventNode(id, label), uniqueAlertsCount: action.alerts.length });
      actionsByNodeId.set(id, {
        action,
        record:
          action.sourceRecord ?? (action.processEvent?.inferred ? undefined : action.processEvent),
      });
      if (action !== launchAction) {
        connect(action.kind === 'process' ? runtimeId : sessionId, id);
      }
      if (action.processEvent?.inferred) {
        const relationshipId = `command-match:${action.key}`;
        const processId = `inferred-process:${action.key}`;
        labelNode(relationshipId, t.MATCHED_BY_COMMAND);
        nodes.push(eventNode(processId, t.INFERRED_PROCESS(action.processEvent.name)));
        connect(id, relationshipId, 'dashed');
        connect(relationshipId, processId, 'dashed');
        actionsByNodeId.set(processId, { action, record: action.processEvent });
      }
    }
  }

  for (const tool of new Set(session.toolNames)) {
    if (!toolNamesWithCalls.has(tool)) {
      const id = `reported-tool:${tool}`;
      labelNode(id, t.REPORTED_TOOL(tool));
      connect(sessionId, id);
    }
  }

  return { nodes, edges, actionsByNodeId };
};

/** Gives the shared graph one recorded neighbour to fit with the selected action. */
export const focusSessionGraph = (graph: SessionGraph, actionNodeId: string) => {
  const edge =
    graph.edges.find(({ target }) => target === actionNodeId) ??
    graph.edges.find(({ source }) => source === actionNodeId);
  return {
    nodes: graph.nodes.filter(
      ({ id }) => id === actionNodeId || id === edge?.source || id === edge?.target
    ),
    edges: edge ? [edge] : [],
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { useOnSelectionChange } from '@xyflow/react';
import { buildDataTableRecord } from '@kbn/discover-utils';
import {
  Graph,
  type NodeViewModel,
  type EventNodeViewModel,
} from '@kbn/cloud-security-posture-graph';
import { useHasGraphVisualizationLicense } from '../../../../common/hooks/use_has_graph_visualization_license';
import { useFlyoutApi } from '../../../../flyout_v2/use_flyout_api';
import { useRequesterPeople, getRequesterKey } from '../hooks/use_requester_people';
import type { SessionRecord } from '../sessions/session_records';
import { MockBadge } from '../components/agent_status_badges';
import type { ActionItem } from './action_model';
import { returnToTrigger } from './return_to_trigger';
import * as actionLabels from './action_translations';
import {
  buildSessionGraph,
  focusSessionGraph,
  getActionNodeId,
} from './session_graph/build_session_graph';
import * as t from './session_graph/translations';

export const SESSION_MAP_TEST_ID = 'aiSessionMap';

interface SessionMapProps {
  session: SessionRecord;
  actions: readonly ActionItem[];
  selectedActionKey?: string;
  onSelectAction: (key: string) => void;
  partial: boolean;
  scopeId: string;
}

const keepOverview = () => 'fit-view' as const;

// The shared graph renders its children inside React Flow, so node body selection can use its hook.
const SyncNodeSelection = ({
  onChange,
}: {
  onChange: Parameters<typeof useOnSelectionChange>[0]['onChange'];
}) => {
  useOnSelectionChange({ onChange });
  return null;
};

const SessionGraph = ({
  session,
  actions,
  selectedActionKey,
  onSelectAction,
  partial,
  scopeId,
}: SessionMapProps) => {
  const [viewWholeMap, setViewWholeMap] = useState(false);
  const { openUserFlyoutAsChild, openHostFlyoutAsChild, openDocumentFlyoutFromIndexAsChild } =
    useFlyoutApi();
  const { id, agentName, requesterEmail, hostId, hostName } = session;
  const accounts = useMemo(
    () => (requesterEmail ? [{ toolName: agentName, accountEmail: requesterEmail }] : []),
    [agentName, requesterEmail]
  );
  const people = useRequesterPeople(accounts);
  const person =
    requesterEmail && people.data?.installed
      ? people.data.byAccount.get(getRequesterKey(agentName, requesterEmail))?.person
      : undefined;
  const graph = useMemo(
    () => buildSessionGraph({ session, actions, person }),
    [session, actions, person]
  );
  const selectedNodeId = selectedActionKey ? getActionNodeId(selectedActionKey) : undefined;
  const focusAction = !viewWholeMap && selectedNodeId !== undefined;
  const visible = useMemo(
    () => (focusAction ? focusSessionGraph(graph, selectedNodeId) : graph),
    [focusAction, graph, selectedNodeId]
  );
  const selectGraphNode = useCallback<Parameters<typeof useOnSelectionChange>[0]['onChange']>(
    ({ nodes: selectedNodes }) => {
      if (selectedNodes.length !== 1) return;
      const selectedAction = graph.actionsByNodeId.get(selectedNodes[0].id)?.action;
      if (selectedAction && selectedAction.key !== selectedActionKey) {
        onSelectAction(selectedAction.key);
      }
    },
    [graph.actionsByNodeId, onSelectAction, selectedActionKey]
  );
  const nodes = useMemo((): NodeViewModel[] => {
    return visible.nodes.map((node): NodeViewModel => {
      if (node.kind !== 'event') return node;

      const entry = graph.actionsByNodeId.get(node.id);
      if (entry) {
        const { action, record } = entry;
        const select = () => onSelectAction(action.key);
        const toolbarItemsFn: NonNullable<EventNodeViewModel['toolbarItemsFn']> = () => [
          {
            iconType: 'crosshairs',
            label: t.SELECT_ACTION(node.label ?? action.title),
            onClick: select,
            testSubject: 'aiSessionMapSelectAction',
          },
          ...(record
            ? [
                {
                  iconType: 'document',
                  label:
                    action.processEvent?.inferred && record === action.processEvent
                      ? actionLabels.OPEN_PROCESS_INFERRED
                      : record === action.processEvent
                      ? actionLabels.OPEN_PROCESS
                      : actionLabels.OPEN_SOURCE_RECORD,
                  onClick: () => {
                    select();
                    const trigger = document.activeElement;
                    const child = openDocumentFlyoutFromIndexAsChild(
                      {
                        documentId: record.id,
                        indexName: record.index,
                      },
                      { useMainHistory: true }
                    );
                    if (trigger instanceof HTMLElement) returnToTrigger(child, trigger);
                  },
                  testSubject: 'aiSessionMapOpenRecord',
                },
              ]
            : []),
        ];
        return { ...node, isOrigin: node.id === selectedNodeId, nodeClick: select, toolbarItemsFn };
      }

      const host = hostName ?? hostId;
      if (node.id === 'host' && hostId && host) {
        const open = () => {
          const trigger = document.activeElement;
          const child = openHostFlyoutAsChild(
            {
              hostName: host,
              hit: buildDataTableRecord({
                _id: id,
                _index: '',
                _source: { host: { id: hostId, name: hostName } },
              }),
              scopeId,
            },
            { useMainHistory: true }
          );
          if (trigger instanceof HTMLElement) returnToTrigger(child, trigger);
        };
        return {
          ...node,
          nodeClick: open,
          toolbarItemsFn: () => [{ iconType: 'storage', label: t.OPEN_HOST, onClick: open }],
        };
      }
      if (node.id === 'person' && person) {
        const open = () => {
          const trigger = document.activeElement;
          const child = openUserFlyoutAsChild(
            {
              userName: person.name,
              entityId: person.entityId,
              mode: 'resolved',
              scopeId,
            },
            { useMainHistory: true }
          );
          if (trigger instanceof HTMLElement) returnToTrigger(child, trigger);
        };
        return {
          ...node,
          nodeClick: open,
          toolbarItemsFn: () => [{ iconType: 'user', label: t.OPEN_PERSON, onClick: open }],
        };
      }
      return node;
    });
  }, [
    graph.actionsByNodeId,
    hostId,
    hostName,
    id,
    onSelectAction,
    openDocumentFlyoutFromIndexAsChild,
    openHostFlyoutAsChild,
    openUserFlyoutAsChild,
    person,
    scopeId,
    selectedNodeId,
    visible.nodes,
  ]);

  const focusedLabel = focusAction
    ? visible.nodes.find(({ id: nodeId }) => nodeId === selectedNodeId)?.label
    : undefined;
  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj={SESSION_MAP_TEST_ID}>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem>
          <EuiTitle size="xxs">
            <h4>{t.TITLE}</h4>
          </EuiTitle>
        </EuiFlexItem>
        {(session.isMock || actions.some(({ isMock }) => isMock)) && (
          <EuiFlexItem grow={false}>
            <MockBadge />
          </EuiFlexItem>
        )}
        {(partial || people.isError) && (
          <EuiFlexItem grow={false}>
            <EuiBadge color="warning" data-test-subj="aiSessionMapPartial">
              {t.PARTIAL}
            </EuiBadge>
          </EuiFlexItem>
        )}
        {selectedNodeId !== undefined && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              onClick={() => setViewWholeMap(focusAction)}
              data-test-subj="aiSessionMapToggleView"
            >
              {focusAction ? t.WHOLE_MAP : t.FOCUS_ACTION}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      {focusedLabel && (
        <EuiText size="s" data-test-subj="aiSessionMapFocusedAction">
          <strong>{focusedLabel}</strong>
        </EuiText>
      )}
      <Graph
        key={focusAction ? 'action' : 'whole'}
        nodes={nodes}
        edges={visible.edges}
        interactive
        onCenterGraphAfterRefresh={keepOverview}
        css={{ height: 340, width: '100%' }}
      >
        <SyncNodeSelection onChange={selectGraphNode} />
      </Graph>
    </EuiPanel>
  );
};

export const SessionMap = (props: SessionMapProps) =>
  useHasGraphVisualizationLicense() ? <SessionGraph {...props} /> : null;

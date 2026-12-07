/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonEmpty,
  EuiCodeBlock,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { useFlyoutApi } from '../../../../flyout_v2/use_flyout_api';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { esqlRecords } from '../hooks/esql';
import { SET_UNMAPPED_NULLIFY } from '../../home/entities_grid/queries/esql';
import { getEndpointProcessIndex } from '../constants';
import { describeToolReport, type ActionItem, type RecordRef } from './action_model';
import { ObservedEvents, TargetEffect } from './action_evidence';
import { ConversationAlert } from './conversation_alert';
import { ConversationFinding } from './conversation_finding';
import * as t from './action_translations';
import * as conversation from './conversation_translations';
import { returnToTrigger } from './return_to_trigger';

export const ACTION_PANEL_TEST_ID = 'aiActionPanel';

/** The process exit code, read from the process's end event. Absent when Defend recorded no end event. */
const useProcessExitCode = (entityId: string | undefined) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: ['ai-agent-action-exit', spaceId, entityId],
    enabled: !!spaceId && !!entityId,
    queryFn: async ({ signal }): Promise<{ recorded: boolean; exitCode?: number }> => {
      const rows = await esqlRecords(
        data.search,
        [
          SET_UNMAPPED_NULLIFY,
          `FROM ${getEndpointProcessIndex(spaceId ?? 'default')}`,
          `| WHERE process.entity_id == "${(entityId ?? '').replace(
            /"/g,
            '\\"'
          )}" AND MV_CONTAINS(event.action, "end")`,
          '| KEEP process.exit_code',
          '| LIMIT 1',
        ].join('\n'),
        'action_exit',
        signal
      );
      const code = rows[0]?.['process.exit_code'];
      return typeof code === 'number'
        ? { recorded: true, exitCode: code }
        : { recorded: rows.length > 0 };
    },
  });
};

export const ActionPanel = ({
  item,
  canOpenMap,
  onLocate,
  onOpenFinding,
}: {
  item: ActionItem;
  canOpenMap: boolean;
  onLocate: (trigger: HTMLElement, view: 'timeline' | 'map', key: string) => void;
  onOpenFinding: (trigger: HTMLElement, finding: PolicyFinding) => void;
}) => {
  const { openDocumentFlyoutFromIndexAsChild } = useFlyoutApi();
  const exit = useProcessExitCode(item.processEvent?.entityId);
  const open = (trigger: HTMLElement, { id, index }: RecordRef) =>
    returnToTrigger(
      openDocumentFlyoutFromIndexAsChild(
        { documentId: id, indexName: index },
        { useMainHistory: true }
      ),
      trigger
    );
  const processExit = !item.processEvent
    ? conversation.NO_PROCESS
    : exit.isError
    ? conversation.EXIT_UNAVAILABLE
    : exit.isLoading
    ? '…'
    : exit.data?.exitCode !== undefined
    ? `${exit.data.exitCode}${item.processEvent.inferred ? t.INFERRED : ''}`
    : conversation.EXIT_NOT_RECORDED;
  const processEvents = item.processEvents ?? (item.processEvent ? [item.processEvent] : []);
  const sourceRecord = item.sourceRecord;
  return (
    <div data-test-subj={ACTION_PANEL_TEST_ID} css={{ overflowWrap: 'anywhere' }}>
      <EuiDescriptionList
        type="column"
        compressed
        data-test-subj="aiActionOutcomes"
        listItems={[
          {
            title: t.TOOL_REPORTED,
            description:
              item.kind === 'tool_call'
                ? `${describeToolReport(item.report)}${
                    item.report?.durationMs !== undefined ? ` · ${item.report.durationMs} ms` : ''
                  }`
                : t.NO_VENDOR_RECORD,
          },
          { title: t.PROCESS_EXIT, description: processExit },
          {
            title: t.TARGET_EFFECT,
            description: (
              <TargetEffect
                command={item.argumentsText ?? item.title}
                time={item.time}
                onOpen={open}
              />
            ),
          },
        ]}
      />
      {processEvents.length > 0 && (
        <>
          <EuiSpacer size="s" />
          <ObservedEvents entityIds={processEvents.map(({ entityId }) => entityId)} onOpen={open} />
        </>
      )}
      {item.argumentsText && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs">
            <strong>{t.ARGUMENTS}</strong>
          </EuiText>
          <EuiCodeBlock whiteSpace="pre-wrap" fontSize="s" paddingSize="s" isCopyable>
            {item.argumentsText}
          </EuiCodeBlock>
        </>
      )}
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="s" responsive={false} wrap>
        {sourceRecord && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="document"
              onClick={(event: React.MouseEvent<HTMLElement>) =>
                open(event.currentTarget, sourceRecord)
              }
              data-test-subj="aiActionOpenRecord"
            >
              {t.OPEN_SOURCE_RECORD}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
        {processEvents.map((record) => (
          <EuiFlexItem grow={false} key={`${record.index}:${record.id}`}>
            <EuiButtonEmpty
              size="xs"
              iconType="commandLine"
              onClick={(event: React.MouseEvent<HTMLElement>) => open(event.currentTarget, record)}
              data-test-subj="aiActionOpenProcess"
            >
              {record.inferred ? t.OPEN_PROCESS_INFERRED : t.OPEN_PROCESS}
              {record.name && ` · ${record.name}`}
            </EuiButtonEmpty>
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
      {item.policyFindings.map((finding) => (
        <React.Fragment key={`${finding.policyId}-${finding.actionKey}`}>
          <EuiSpacer size="s" />
          <ConversationFinding finding={finding} onOpenFinding={onOpenFinding} />
        </React.Fragment>
      ))}
      {item.alerts.map((alert) => (
        <React.Fragment key={alert.id}>
          <EuiSpacer size="s" />
          <ConversationAlert alert={alert} />
        </React.Fragment>
      ))}
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="xs"
            onClick={(event: React.MouseEvent<HTMLElement>) =>
              onLocate(event.currentTarget, 'timeline', item.key)
            }
          >
            {conversation.LOCATE_TIMELINE}
          </EuiButtonEmpty>
        </EuiFlexItem>
        {canOpenMap && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              onClick={(event: React.MouseEvent<HTMLElement>) =>
                onLocate(event.currentTarget, 'map', item.key)
              }
            >
              {conversation.LOCATE_MAP}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </div>
  );
};

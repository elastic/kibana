/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiCodeBlock,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
  useGeneratedHtmlId,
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
import {
  CANDIDATE_CAPTION,
  describeCandidates,
  describeObserved,
  describeObservedParts,
  getS3Bucket,
  SHOWN_OBSERVED,
  useCandidateEffects,
  useObservedEvents,
} from './action_evidence';
import { Code, EvidenceList, type EvidenceItem } from './evidence_list';
import { MATCHED_NOTE as EVIDENCE_MATCHED_NOTE } from './evidence_translations';
import { getAgentDisplayName } from '../utils';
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
  agentName,
  openEvidence,
  onToggleEvidence,
  onLocate,
  onOpenFinding,
}: {
  item: ActionItem;
  canOpenMap: boolean;
  /** The tool the conversation is with, to name the source of the tool call's own record. */
  agentName?: string;
  /** The evidence rows that are open. The caller keeps them, so they outlast a visit to the Timeline. */
  openEvidence: ReadonlySet<string>;
  onToggleEvidence: (key: string, isOpen: boolean) => void;
  onLocate: (trigger: HTMLElement, view: 'timeline' | 'map', key: string) => void;
  onOpenFinding: (trigger: HTMLElement, finding: PolicyFinding) => void;
}) => {
  const { openDocumentFlyoutFromIndexAsChild } = useFlyoutApi();
  const [showArguments, setShowArguments] = useState(false);
  const [showAllObserved, setShowAllObserved] = useState(false);
  const argumentsId = useGeneratedHtmlId({ prefix: 'aiActionArguments' });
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
    ? undefined
    : exit.isError
    ? conversation.EXIT_UNAVAILABLE
    : exit.isLoading
    ? '…'
    : exit.data?.exitCode !== undefined
    ? `${exit.data.exitCode}${item.processEvent.inferred ? t.INFERRED : ''}`
    : conversation.EXIT_NOT_RECORDED;
  const processEvents = item.processEvents ?? (item.processEvent ? [item.processEvent] : []);
  const observed = useObservedEvents(processEvents.map(({ entityId }) => entityId));
  const bucket = getS3Bucket(item.argumentsText ?? item.title);
  const candidates = useCandidateEffects(bucket, item.time);
  const found = candidates.data ?? [];
  const events = observed.data ?? [];
  const sourceName = getAgentDisplayName(agentName ?? item.toolName ?? '');

  // The evidence: every record this action rests on, each of which opens.
  const evidence: EvidenceItem[] = [
    ...(item.sourceRecord
      ? [
          {
            key: 'source',
            kind: 'tool_call' as const,
            icon: 'document',
            what: (
              <>
                {t.TOOL_CALL_ROW} {item.toolName && <Code>{item.toolName}</Code>}
              </>
            ),
            source: sourceName,
            record: item.sourceRecord,
            label: `${t.TOOL_CALL_ROW} ${item.toolName ?? ''}`.trim(),
          },
        ]
      : []),
    ...processEvents.map(
      (record): EvidenceItem => ({
        key: `process:${record.entityId}`,
        kind: 'process',
        icon: 'commandLine',
        what: (
          <>
            {t.PROCESS_ROW} {record.name && <Code>{record.name}</Code>}
          </>
        ),
        tags: record.inferred ? [{ label: t.MATCHED_BY_COMMAND_TEXT }] : undefined,
        note: record.inferred ? EVIDENCE_MATCHED_NOTE : undefined,
        source: t.ELASTIC_DEFEND,
        record,
        label: `${t.PROCESS_ROW} ${record.name ?? ''}`.trim(),
      })
    ),
    ...(showAllObserved ? events : events.slice(0, SHOWN_OBSERVED)).map(
      (event): EvidenceItem => ({
        key: `${event.index}:${event.id}`,
        kind: event.kind,
        icon: event.kind === 'file' ? 'document' : 'globe',
        what: describeObservedParts(event),
        source: event.process ? `${t.ELASTIC_DEFEND} · ${event.process}` : t.ELASTIC_DEFEND,
        record: event,
        label: describeObserved(event),
      })
    ),
    ...found.map(
      (event): EvidenceItem => ({
        key: `${event.index}:${event.id}`,
        kind: 'cloudtrail',
        icon: 'cloudStormy',
        what: (
          <>
            <Code>{event.action}</Code> {t.ON_BUCKET(bucket ?? '')}
          </>
        ),
        tags: [
          { label: t.CANDIDATE_TAG },
          ...(event.isMock ? [{ label: t.MOCK_TAG, mock: true }] : []),
        ],
        note: CANDIDATE_CAPTION,
        source: 'AWS CloudTrail',
        record: event,
        label: `${event.action} ${bucket ?? ''}`.trim(),
      })
    ),
  ];
  const hiddenObserved = showAllObserved ? 0 : Math.max(0, events.length - SHOWN_OBSERVED);
  const { alerts, policyFindings: findings } = item;
  return (
    <div data-test-subj={ACTION_PANEL_TEST_ID} css={{ overflowWrap: 'anywhere' }}>
      {(alerts.length > 0 || findings.length > 0) && (
        <>
          <EuiText size="xs" color="subdued" css={{ fontWeight: 600 }}>
            {t.DETECTION}
          </EuiText>
          <EuiSpacer size="xs" />
          {findings.map((finding) => (
            <React.Fragment key={`${finding.policyId}-${finding.actionKey}`}>
              <ConversationFinding finding={finding} onOpenFinding={onOpenFinding} />
              <EuiSpacer size="s" />
            </React.Fragment>
          ))}
          {alerts.map((alert) => (
            <React.Fragment key={alert.id}>
              <ConversationAlert alert={alert} />
              <EuiSpacer size="s" />
            </React.Fragment>
          ))}
        </>
      )}
      <EuiText size="xs" color="subdued" css={{ fontWeight: 600 }}>
        {t.OUTCOME}
      </EuiText>
      <EuiSpacer size="xs" />
      <dl
        data-test-subj="aiActionOutcomes"
        css={{ display: 'flex', flexWrap: 'wrap', gap: '4px 28px', margin: 0 }}
      >
        <Fact
          title={t.TOOL_REPORTED}
          value={
            item.kind === 'tool_call'
              ? `${describeToolReport(item.report)}${
                  item.report?.durationMs !== undefined ? ` · ${item.report.durationMs} ms` : ''
                }`
              : t.NO_VENDOR_RECORD
          }
        />
        {processExit !== undefined && <Fact title={t.PROCESS_EXIT} value={processExit} />}
        <Fact
          title={t.TARGET_EFFECT}
          value={
            found.length > 0 ? (
              <>
                {describeCandidates(found.length)}
                {found.some(({ isMock }) => isMock) && (
                  <EuiBadge color="warning" css={{ marginInlineStart: 6 }}>
                    {t.MOCK_TAG}
                  </EuiBadge>
                )}
              </>
            ) : (
              t.NOT_RECORDED
            )
          }
        />
      </dl>
      {evidence.length > 0 && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs" color="subdued" css={{ fontWeight: 600 }}>
            {t.EVIDENCE_COUNT(evidence.length + hiddenObserved)}
          </EuiText>
          <EuiSpacer size="xs" />
          <EvidenceList
            items={evidence}
            openKeys={openEvidence}
            onToggle={onToggleEvidence}
            onOpen={open}
          />
          {hiddenObserved > 0 && (
            <EuiButtonEmpty
              size="xs"
              flush="left"
              onClick={() => setShowAllObserved(true)}
              data-test-subj="aiActionObservedMore"
            >
              {t.SHOW_MORE_RECORDS(hiddenObserved)}
            </EuiButtonEmpty>
          )}
          {found.length > 0 && (
            <EuiText size="xs" color="subdued" data-test-subj="aiActionCandidateBasis">
              {CANDIDATE_CAPTION}
            </EuiText>
          )}
        </>
      )}
      {showArguments && item.argumentsText && (
        <>
          <EuiSpacer size="s" />
          <EuiCodeBlock
            id={argumentsId}
            whiteSpace="pre-wrap"
            fontSize="s"
            paddingSize="s"
            isCopyable
            data-test-subj="aiActionArguments"
          >
            {item.argumentsText}
          </EuiCodeBlock>
        </>
      )}
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="s" responsive={false} wrap justifyContent="flexEnd">
        {item.argumentsText && (
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              color="text"
              aria-expanded={showArguments}
              aria-controls={argumentsId}
              onClick={() => setShowArguments((shown) => !shown)}
              data-test-subj="aiActionShowArguments"
            >
              {showArguments ? t.HIDE_ARGUMENTS : t.SHOW_ARGUMENTS}
            </EuiButton>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            color="text"
            onClick={(event: React.MouseEvent<HTMLElement>) =>
              onLocate(event.currentTarget, 'timeline', item.key)
            }
            data-test-subj="aiActionLocateTimeline"
          >
            {t.TIMELINE_BUTTON}
          </EuiButton>
        </EuiFlexItem>
        {canOpenMap && (
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              color="text"
              onClick={(event: React.MouseEvent<HTMLElement>) =>
                onLocate(event.currentTarget, 'map', item.key)
              }
              data-test-subj="aiActionLocateMap"
            >
              {t.MAP_BUTTON}
            </EuiButton>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </div>
  );
};

const Fact = ({ title, value }: { title: string; value: React.ReactNode }) => (
  <div css={{ minWidth: 0 }}>
    <dt>
      <EuiText size="xs" color="subdued">
        {title}
      </EuiText>
    </dt>
    <dd css={{ margin: 0 }}>
      <EuiText size="s">{value}</EuiText>
    </dd>
  </div>
);

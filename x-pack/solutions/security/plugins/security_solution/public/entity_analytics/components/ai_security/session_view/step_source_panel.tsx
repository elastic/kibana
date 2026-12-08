/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer, EuiText } from '@elastic/eui';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { useFlyoutApi } from '../../../../flyout_v2/use_flyout_api';
import { getAgentDisplayName } from '../utils';
import type { RecordRef } from './action_model';
import { ConversationAlert } from './conversation_alert';
import { ConversationFinding } from './conversation_finding';
import { Code, EvidenceList, type EvidenceItem } from './evidence_list';
import type { ConversationStep } from './conversation_steps';
import { returnToTrigger } from './return_to_trigger';
import * as action from './action_translations';
import * as t from './conversation_translations';

export const STEP_SOURCE_PANEL_TEST_ID = 'aiStepSourcePanel';

const getEvidence = (step: ConversationStep, agentName: string): EvidenceItem | undefined => {
  const { sourceRecord, kind } = step;
  if (!sourceRecord) return undefined;
  if (kind === 'launch' || step.sourceKind === 'process') {
    return {
      key: 'source',
      kind: 'process',
      icon: 'commandLine',
      what: (
        <>
          {action.PROCESS_ROW} {step.sourceName && <Code>{step.sourceName}</Code>}
        </>
      ),
      source: action.ELASTIC_DEFEND,
      record: sourceRecord,
      label: `${action.PROCESS_ROW} ${step.sourceName ?? ''}`.trim(),
    };
  }
  const prompt = kind === 'prompt';
  return {
    key: 'source',
    kind: prompt ? 'prompt' : 'permission',
    icon: prompt ? 'editorComment' : 'lock',
    what: prompt ? t.PROMPT_RECORD : t.PERMISSION_RECORD,
    source: getAgentDisplayName(agentName),
    record: sourceRecord,
    label: prompt ? t.PROMPT_RECORD : t.PERMISSION_RECORD,
  };
};

/**
 * What a launch, a prompt or a permission change opens: what was detected on it, and the one record it rests on. It has no
 * outcome, because nothing ran.
 */
export const StepSourcePanel = ({
  step,
  agentName,
  openEvidence,
  onToggleEvidence,
  onOpenFinding,
}: {
  step: ConversationStep;
  agentName: string;
  openEvidence: ReadonlySet<string>;
  onToggleEvidence: (key: string, isOpen: boolean) => void;
  onOpenFinding: (trigger: HTMLElement, finding: PolicyFinding) => void;
}) => {
  const { openDocumentFlyoutFromIndexAsChild } = useFlyoutApi();
  const open = (trigger: HTMLElement, { id, index }: RecordRef) =>
    returnToTrigger(
      openDocumentFlyoutFromIndexAsChild(
        { documentId: id, indexName: index },
        { useMainHistory: true }
      ),
      trigger
    );
  const evidence = getEvidence(step, agentName);
  const { alerts, findings } = step;
  return (
    <div data-test-subj={STEP_SOURCE_PANEL_TEST_ID} css={{ overflowWrap: 'anywhere' }}>
      {(alerts.length > 0 || findings.length > 0) && (
        <>
          <EuiText size="xs" color="subdued" css={{ fontWeight: 600 }}>
            {action.DETECTION}
          </EuiText>
          <EuiSpacer size="xs" />
          {findings.map((finding) => (
            <React.Fragment key={`${finding.policyId}-${finding.actionKey}`}>
              <ConversationFinding finding={finding} onOpenFinding={onOpenFinding} />
              <EuiSpacer size="s" />
            </React.Fragment>
          ))}
          {alerts.map((alert) => (
            <React.Fragment key={`${alert.index ?? ''}:${alert.id}`}>
              <ConversationAlert alert={alert} />
              <EuiSpacer size="s" />
            </React.Fragment>
          ))}
        </>
      )}
      {evidence && (
        <>
          <EuiText size="xs" color="subdued" css={{ fontWeight: 600 }}>
            {action.EVIDENCE_COUNT(1)}
          </EuiText>
          <EuiSpacer size="xs" />
          <EvidenceList
            items={[evidence]}
            openKeys={openEvidence}
            onToggle={onToggleEvidence}
            onOpen={open}
          />
        </>
      )}
    </div>
  );
};

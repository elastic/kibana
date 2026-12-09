/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { EuiIcon, EuiText, useEuiTheme, useGeneratedHtmlId, type IconType } from '@elastic/eui';
import { PreferenceFormattedDate } from '../../../../common/components/formatted_date';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { getPolicy } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { DetectionSeverityBadge, getShortRuleName } from '../components/detection_badge';
import type { RulePhrases } from '../hooks/use_rule_phrases';
import { ActionPanel } from './action_panel';
import { getStepDetections, type ConversationStep } from './conversation_steps';
import { PromptBlock } from './prompt_block';
import { StepSourcePanel } from './step_source_panel';
import * as t from './conversation_translations';

const ICONS: Readonly<Record<ConversationStep['kind'], IconType>> = {
  launch: 'gear',
  prompt: 'editorComment',
  permission: 'lock',
  tool_call: 'wrench',
  process: 'commandLine',
};

/** Where the step's own text starts, which an open step's body lines up with. */
const TIME_COLUMN = '4rem';
const ICON_COLUMN = '1.25rem';
const CHEVRON_COLUMN = '1rem';

const DetectionLines = ({ step }: { step: ConversationStep }) => {
  const { euiTheme } = useEuiTheme();
  const detections = getStepDetections(step);
  if (detections.length === 0) return null;
  return (
    <div css={{ marginBlockStart: euiTheme.size.xxs }}>
      {detections.map((detection) => {
        const isAlert = detection.kind === 'alert';
        const severity = isAlert
          ? detection.alert.severity
          : getPolicy(detection.finding.policyId)?.severity;
        const name = isAlert
          ? (detection.alert.eventRuleName ??
            (detection.alert.ruleName ? getShortRuleName(detection.alert.ruleName) : t.ALERT))
          : (getPolicy(detection.finding.policyId)?.name ?? t.POLICY_FINDING);
        return (
          <div
            key={
              isAlert
                ? `alert:${detection.alert.index ?? ''}:${detection.alert.id}`
                : `finding:${detection.finding.policyId}:${detection.finding.actionKey}`
            }
            css={{
              display: 'grid',
              gridTemplateColumns: '5.5rem minmax(0, 1fr)',
              columnGap: euiTheme.size.s,
              alignItems: 'baseline',
            }}
            data-test-subj="aiConversationStepDetection"
          >
            <DetectionSeverityBadge severity={severity} />
            <EuiText size="s" css={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              {name}{' '}
              <EuiText size="s" component="span" color="subdued">
                {isAlert ? t.KIND_ALERT : t.KIND_FINDING}
              </EuiText>
            </EuiText>
          </div>
        );
      })}
    </div>
  );
};

/**
 * One step of the conversation. The whole row opens it and a closed step has no link. A prompt shows its text while closed;
 * every other step shows its title, in bold, and what was detected on it. Open, it says what an action says, and its
 * detections move from under the title to the Detection section.
 */
export const ConversationStepRow = ({
  step,
  agentName,
  isOpen,
  selected,
  scrollIntoView,
  canOpenMap,
  promptRules,
  openEvidence,
  onToggle,
  onToggleEvidence,
  onLocate,
  onOpenFinding,
  onRegister,
}: {
  step: ConversationStep;
  agentName: string;
  isOpen: boolean;
  selected: boolean;
  /** The step a lead, an alert or a finding asked for: it scrolls into view once. */
  scrollIntoView: boolean;
  canOpenMap: boolean;
  promptRules: readonly RulePhrases[];
  openEvidence: ReadonlySet<string>;
  onToggle: (isOpen: boolean) => void;
  onToggleEvidence: (key: string, isOpen: boolean) => void;
  onLocate: (trigger: HTMLElement, view: 'map', key: string) => void;
  onOpenFinding: (trigger: HTMLElement, finding: PolicyFinding) => void;
  onRegister: (key: string, id: string) => () => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const id = useGeneratedHtmlId({ prefix: 'aiConversationStep' });
  const buttonId = `${id}-trigger`;
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => onRegister(step.key, buttonId), [step.key, buttonId, onRegister]);
  useLayoutEffect(() => {
    if (scrollIntoView) row.current?.scrollIntoView?.({ block: 'start' });
  }, [scrollIntoView]);
  const { action, alerts } = step;
  // The alerts the step took, which can be more than the action found by its processes.
  const panelItem = useMemo(() => (action ? { ...action, alerts } : undefined), [action, alerts]);
  const background = isOpen || selected ? euiTheme.colors.backgroundBaseSubdued : undefined;
  return (
    <div
      ref={row}
      data-test-subj={`aiActionStep-${step.key}`}
      aria-current={selected || undefined}
      css={{
        borderBlockStart: euiTheme.border.thin,
        background,
        '@container (max-width: 560px)': {
          '& .aiConversationStepIcon': { display: 'none' },
          '& .aiConversationStepGrid': {
            gridTemplateColumns: `${TIME_COLUMN} minmax(0, 1fr) ${CHEVRON_COLUMN}`,
          },
          '& .aiConversationStepBody': { paddingInlineStart: euiTheme.size.base },
        },
      }}
    >
      {/* The whole row is a bigger target for the mouse; the step's own button is the keyboard and screen reader way in. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events */}
      <div
        className="aiConversationStepGrid"
        css={{
          display: 'grid',
          gridTemplateColumns: `${TIME_COLUMN} ${ICON_COLUMN} minmax(0, 1fr) ${CHEVRON_COLUMN}`,
          columnGap: euiTheme.size.s,
          alignItems: 'start',
          padding: `${euiTheme.size.s} ${euiTheme.size.xs}`,
          cursor: 'pointer',
        }}
        onClick={(event) => {
          const target = event.target as HTMLElement;
          // A control inside the row keeps its own click, and a click that ends a text selection is not a toggle.
          if (target.closest('a, [data-no-toggle]') || window.getSelection()?.toString()) return;
          onToggle(!isOpen);
        }}
      >
        <EuiText size="xs" color="subdued" css={{ fontVariantNumeric: 'tabular-nums' }}>
          <PreferenceFormattedDate value={new Date(step.time)} dateFormat="HH:mm:ss" />
        </EuiText>
        <EuiIcon
          className="aiConversationStepIcon"
          type={ICONS[step.kind]}
          size="m"
          color="subdued"
          aria-hidden={true}
        />
        <div css={{ minWidth: 0 }}>
          <button
            type="button"
            id={buttonId}
            aria-expanded={isOpen}
            aria-controls={`${id}-body`}
            title={step.hover}
            css={{
              all: 'unset',
              display: 'block',
              cursor: 'pointer',
              width: '100%',
              overflowWrap: 'anywhere',
              borderRadius: euiTheme.border.radius.small,
              '&:focus-visible': {
                outline: `${euiTheme.focus.width} solid ${euiTheme.focus.color}`,
                outlineOffset: euiTheme.size.xxs,
              },
            }}
          >
            <EuiText size="s" component="span">
              <strong>{step.title}</strong>
            </EuiText>
            {step.note && (
              <EuiText
                size="xs"
                component="span"
                color="subdued"
                css={{ marginInlineStart: euiTheme.size.s }}
              >
                {step.note}
              </EuiText>
            )}
          </button>
          {step.kind === 'prompt' && <PromptBlock text={step.text} rules={promptRules} />}
          {!isOpen && <DetectionLines step={step} />}
        </div>
        <EuiIcon
          type={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
          size="s"
          color="subdued"
          aria-hidden={true}
        />
      </div>
      {isOpen && (
        <div
          id={`${id}-body`}
          className="aiConversationStepBody"
          css={{
            padding: `0 ${euiTheme.size.base} ${euiTheme.size.base}`,
            paddingInlineStart: `calc(${TIME_COLUMN} + ${ICON_COLUMN} + ${euiTheme.size.s} * 2 + ${euiTheme.size.xs})`,
            overflowWrap: 'anywhere',
          }}
        >
          {panelItem ? (
            <ActionPanel
              item={panelItem}
              canOpenMap={canOpenMap}
              agentName={agentName}
              openEvidence={openEvidence}
              onToggleEvidence={onToggleEvidence}
              onLocate={onLocate}
              onOpenFinding={onOpenFinding}
            />
          ) : (
            <StepSourcePanel
              step={step}
              agentName={agentName}
              openEvidence={openEvidence}
              onToggleEvidence={onToggleEvidence}
              onOpenFinding={onOpenFinding}
            />
          )}
        </div>
      )}
    </div>
  );
};

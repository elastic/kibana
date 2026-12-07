/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EuiButtonEmpty, EuiIcon, EuiText, useEuiTheme, type IconType } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { PreferenceFormattedDate } from '../../../../common/components/formatted_date';
import type { ActivityStep, ProcessStep, RunAlertRecord } from '../activity/types';
import { DetectionSeverityBadge } from '../components/detection_badge';
import { shortenCommand } from '../utils';
import * as conversation from './conversation_translations';
import {
  buildTimelineEntries,
  collapseRepeats,
  getMostCommonName,
  type TimelineEntry,
} from './timeline_rows';

const ID = 'xpack.securitySolution.entityAnalytics.aiSecurity.timeline';
const t = (id: string, defaultMessage: string, values?: Record<string, string | number>) =>
  i18n.translate(`${ID}.${id}`, { defaultMessage, values });

export const TIMELINE_TEST_ID = 'aiConversationTimeline';

const RANK: Readonly<Record<string, number>> = { low: 1, medium: 2, high: 3, critical: 4 };
const worst = (alerts: readonly RunAlertRecord[]): string | undefined =>
  alerts
    .map(({ severity }) => severity)
    .filter((severity): severity is string => !!severity)
    .sort((a, b) => (RANK[b.toLowerCase()] ?? 0) - (RANK[a.toLowerCase()] ?? 0))[0];

/** One process, small, grey and in a code font. */
const ProcessLine = ({
  step,
  indent = false,
  alerts = [],
  detail,
}: {
  step: ProcessStep;
  indent?: boolean;
  alerts?: readonly RunAlertRecord[];
  detail?: string;
}) => {
  const { euiTheme } = useEuiTheme();
  const line = shortenCommand(step.process.commandLine ?? step.process.name ?? '');
  return (
    <div
      css={{
        paddingInlineStart: indent ? euiTheme.size.base : 0,
        display: 'flex',
        gap: euiTheme.size.s,
        alignItems: 'baseline',
        minWidth: 0,
      }}
      data-test-subj="aiTimelineProcess"
    >
      <code
        title={step.process.commandLine}
        className="eui-textTruncate"
        css={{
          fontFamily: euiTheme.font.familyCode,
          fontSize: euiTheme.size.m,
          color: euiTheme.colors.textSubdued,
        }}
      >
        {line}
      </code>
      {detail && (
        <EuiText size="xs" color="subdued" css={{ whiteSpace: 'nowrap' }}>
          {detail}
        </EuiText>
      )}
      {alerts.length > 0 && (
        <span css={{ whiteSpace: 'nowrap' }}>
          <DetectionSeverityBadge severity={worst(alerts)} />
          <EuiText size="xs" component="span" color="subdued">
            {' · '}
            {t('alerts', '{count, plural, one {# alert} other {# alerts}}', {
              count: alerts.length,
            })}
          </EuiText>
        </span>
      )}
    </div>
  );
};

const sideEffectsText = (step: ProcessStep): string | undefined => {
  const effects = step.sideEffects;
  if (!effects || (effects.fileEvents === 0 && effects.networkEvents === 0)) return undefined;
  return [
    effects.fileEvents > 0 &&
      t('fileEvents', '{count, plural, one {# file event} other {# file events}}', {
        count: effects.fileEvents,
      }),
    effects.networkEvents > 0 &&
      t('networkEvents', '{count, plural, one {# connection} other {# connections}}', {
        count: effects.networkEvents,
      }),
  ]
    .filter(Boolean)
    .join(', ');
};

const Fold = ({
  entry,
  forceOpen,
}: {
  entry: Extract<TimelineEntry, { kind: 'fold' }>;
  forceOpen: boolean;
}) => {
  const [open, setOpen] = useState(forceOpen);
  useEffect(() => {
    if (forceOpen) setOpen(true);
  }, [forceOpen]);
  const name = getMostCommonName(entry.processes);
  const repeats = useMemo(() => collapseRepeats(entry.processes), [entry.processes]);
  return (
    <div data-test-subj="aiTimelineFold">
      <EuiText size="s" color="subdued">
        {name
          ? t('fold.mostly', '{count} processes, mostly {name}.', {
              count: entry.processes.length,
              name,
            })
          : t('fold.count', '{count} processes.', { count: entry.processes.length })}{' '}
        <EuiButtonEmpty
          size="xs"
          flush="both"
          aria-expanded={open}
          onClick={() => setOpen((shown) => !shown)}
          data-test-subj="aiTimelineFoldToggle"
        >
          {open ? t('fold.hide', 'Hide them') : t('fold.show', 'Show them')}
        </EuiButtonEmpty>
      </EuiText>
      {open &&
        repeats.map(({ commandLine, count }) => (
          <div key={commandLine} css={{ display: 'flex', gap: 8, minWidth: 0 }}>
            <code
              title={commandLine}
              className="eui-textTruncate"
              css={({ euiTheme }) => ({
                fontFamily: euiTheme.font.familyCode,
                fontSize: euiTheme.size.m,
                color: euiTheme.colors.textSubdued,
              })}
            >
              {shortenCommand(commandLine)}
            </code>
            {count > 1 && (
              <EuiText size="xs" color="subdued" css={{ whiteSpace: 'nowrap' }}>
                {`× ${count}`}
              </EuiText>
            )}
          </div>
        ))}
    </div>
  );
};

const TIME_COLUMN = '4.5rem';

/**
 * The conversation as it happened. The conversation's own events stand out: a prompt, a tool call and a permission
 * change each have a bold label and a tinted block. The processes Elastic Defend saw recede, and a run of them folds.
 */
export const ConversationTimeline = ({
  steps,
  selectedActionKey,
  locateAction = false,
  hostId,
  conversationId,
  alertSteps,
}: {
  steps: readonly ActivityStep[];
  selectedActionKey?: string;
  locateAction?: boolean;
  hostId?: string;
  conversationId?: string;
  alertSteps: ReadonlyMap<string, readonly RunAlertRecord[]>;
}) => {
  const { euiTheme } = useEuiTheme();
  const entries = useMemo(
    () => buildTimelineEntries({ steps, hostId, conversationId, alertSteps }),
    [steps, hostId, conversationId, alertSteps]
  );
  const selectedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (locateAction && selectedActionKey) selectedRef.current?.focus();
  }, [locateAction, selectedActionKey]);
  if (entries.length === 0) return <EuiText size="s">{conversation.NO_TIMELINE}</EuiText>;

  const block = (color: string, border: string) => ({
    background: color,
    borderInlineStart: `3px solid ${border}`,
    borderRadius: `0 ${euiTheme.border.radius.medium} ${euiTheme.border.radius.medium} 0`,
    padding: `${euiTheme.size.xs} ${euiTheme.size.s}`,
  });
  const row = (
    entry: TimelineEntry,
    icon: IconType,
    content: React.ReactNode,
    selected: boolean
  ) => (
    <div
      key={entry.key}
      ref={selected ? selectedRef : undefined}
      tabIndex={selected ? -1 : undefined}
      aria-current={selected || undefined}
      data-test-subj={selected ? 'aiConversationTimelineSelected' : 'aiTimelineEntry'}
      css={{
        display: 'grid',
        gridTemplateColumns: `${TIME_COLUMN} 1.25rem minmax(0, 1fr)`,
        columnGap: euiTheme.size.s,
        padding: `${euiTheme.size.xs} 0`,
        borderBlockStart: euiTheme.border.thin,
        background: selected ? euiTheme.colors.backgroundBaseHighlighted : undefined,
      }}
    >
      <EuiText size="xs" color="subdued">
        <PreferenceFormattedDate value={new Date(entry.time)} dateFormat="HH:mm:ss" />
      </EuiText>
      <EuiIcon type={icon} size="s" color="subdued" aria-hidden={true} />
      <div css={{ minWidth: 0 }}>{content}</div>
    </div>
  );

  return (
    <div data-test-subj={TIMELINE_TEST_ID}>
      {entries.map((entry) => {
        switch (entry.kind) {
          case 'prompt':
            return row(
              entry,
              'editorComment',
              <>
                <EuiText size="s">
                  <strong>{t('prompt', 'Prompt')}</strong>
                </EuiText>
                <EuiText
                  size="s"
                  css={{
                    ...block(euiTheme.colors.backgroundLightPrimary, euiTheme.colors.primary),
                    marginBlockStart: euiTheme.size.xs,
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                  }}
                >
                  {entry.text ?? (
                    <em>{t('promptNotLogged', 'Prompt submitted, text not logged')}</em>
                  )}
                </EuiText>
              </>,
              false
            );
          case 'permission':
            return row(
              entry,
              'lock',
              <>
                <EuiText size="s">
                  <strong>{t('permission', 'Permission mode changed')}</strong>
                </EuiText>
                <EuiText
                  size="s"
                  css={{
                    ...block(euiTheme.colors.backgroundLightWarning, euiTheme.colors.warning),
                    marginBlockStart: euiTheme.size.xs,
                  }}
                >
                  {entry.words}
                </EuiText>
              </>,
              false
            );
          case 'tool_call': {
            const alerts = [...entry.children, ...(entry.shell ? [entry.shell] : [])].flatMap(
              ({ process }) => alertSteps.get(process.entityId) ?? []
            );
            const selected = selectedActionKey === entry.actionKey;
            const command = entry.step.commandLine ?? entry.step.toolInput;
            return row(
              entry,
              'wrench',
              <>
                <EuiText size="s">
                  <strong>
                    {t('toolCall', 'Tool call · {name}', { name: entry.step.toolName ?? '' })}
                  </strong>
                  {alerts.length > 0 && (
                    <span css={{ marginInlineStart: euiTheme.size.s, whiteSpace: 'nowrap' }}>
                      <DetectionSeverityBadge severity={worst(alerts)} />
                      <EuiText size="xs" component="span" color="subdued">
                        {' · '}
                        {t('alerts', '{count, plural, one {# alert} other {# alerts}}', {
                          count: alerts.length,
                        })}
                      </EuiText>
                    </span>
                  )}
                </EuiText>
                {command && (
                  <code
                    css={{
                      display: 'block',
                      marginBlockStart: euiTheme.size.xs,
                      background: euiTheme.colors.backgroundBaseSubdued,
                      borderRadius: euiTheme.border.radius.medium,
                      padding: `${euiTheme.size.xs} ${euiTheme.size.s}`,
                      fontFamily: euiTheme.font.familyCode,
                      fontSize: euiTheme.size.m,
                      whiteSpace: 'pre-wrap',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {command}
                  </code>
                )}
                {entry.children.map((child) => (
                  <ProcessLine
                    key={child.process.entityId}
                    step={child}
                    indent
                    detail={sideEffectsText(child)}
                  />
                ))}
              </>,
              selected
            );
          }
          case 'process':
            return row(
              entry,
              'commandLine',
              <ProcessLine
                step={entry.step}
                alerts={entry.alerts}
                detail={sideEffectsText(entry.step)}
              />,
              selectedActionKey === entry.actionKey
            );
          case 'fold':
            return row(
              entry,
              'commandLine',
              <Fold
                entry={entry}
                forceOpen={!!selectedActionKey && entry.actionKeys.includes(selectedActionKey)}
              />,
              !!selectedActionKey && entry.actionKeys.includes(selectedActionKey)
            );
          default:
            return row(
              entry,
              'dot',
              <EuiText size="xs" color="subdued">
                {entry.label}
              </EuiText>,
              false
            );
        }
      })}
      <EuiText size="xs" color="subdued" css={{ marginBlockStart: euiTheme.size.s }}>
        {t(
          'caption',
          'Prompts, tool calls and permission changes are what the conversation recorded. Grey lines are processes Elastic Defend saw on the machine.'
        )}
      </EuiText>
    </div>
  );
};

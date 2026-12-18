/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiText,
  EuiTextBlockTruncate,
  EuiTextColor,
  EuiToolTip,
  type EuiTextColorProps,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import React, { useState } from 'react';
import type { StepProblem, StepSummary } from '../../services/unit_preview/simulate_results';
import { PROBLEM_EFFECT_LABELS } from './preview/problem_effect_labels';

// What the preview says a processor did with the sampled records, for its card in the list. It
// is modelled on the processing tab's `ProcessorMetricBadges` and `ProcessorErrors`, which take
// the types of that tab's simulation.

const MAX_LISTED_FIELDS = 10;
const CLAMP_LINES = 3;
const LONG_MESSAGE_LENGTH = 200;

const messageCss = css`
  overflow-wrap: anywhere;
`;

function Count({
  count,
  iconType,
  color,
  tooltip,
  testSubj,
}: {
  count: number;
  iconType: IconType;
  color: EuiTextColorProps['color'];
  tooltip: React.ReactNode;
  testSubj: string;
}) {
  if (count === 0) {
    return null;
  }
  return (
    <EuiFlexItem grow={false}>
      <EuiToolTip position="top" content={tooltip}>
        <span tabIndex={0} data-test-subj={testSubj}>
          <EuiTextColor color={color}>
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiIcon type={iconType} size="s" aria-hidden={true} />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>{count}</EuiFlexItem>
            </EuiFlexGroup>
          </EuiTextColor>
        </span>
      </EuiToolTip>
    </EuiFlexItem>
  );
}

function ChangedTooltip({ count, fields }: { count: number; fields: readonly string[] }) {
  const listed = fields.slice(0, MAX_LISTED_FIELDS);
  return (
    <>
      <p>
        {i18n.translate('xpack.streams.processingFlyout.stepResult.changed', {
          defaultMessage:
            'This processor changed {count, plural, one {# sampled record} other {# sampled records}}',
          values: { count },
        })}
      </p>
      {fields.length > 0 ? (
        <>
          <p>
            {i18n.translate('xpack.streams.processingFlyout.stepResult.fields', {
              defaultMessage: '{count, plural, one {# field} other {# fields}} added or changed:',
              values: { count: fields.length },
            })}
          </p>
          {listed.map((field) => (
            <p key={field} css={messageCss}>
              {field}
            </p>
          ))}
          {fields.length > listed.length ? (
            <p>
              {i18n.translate('xpack.streams.processingFlyout.stepResult.moreFields', {
                defaultMessage: 'and {count} more',
                values: { count: fields.length - listed.length },
              })}
            </p>
          ) : null}
        </>
      ) : null}
    </>
  );
}

/** The message of an error, cut to a few lines with a toggle for the rest when it is long. */
export function ProblemMessage({ message }: { message: string }) {
  const [isExpanded, setExpanded] = useState(false);
  return (
    <>
      {isExpanded ? (
        <div css={messageCss}>{message}</div>
      ) : (
        <EuiTextBlockTruncate lines={CLAMP_LINES} cloneElement>
          <span css={messageCss}>{message}</span>
        </EuiTextBlockTruncate>
      )}
      {message.length > LONG_MESSAGE_LENGTH ? (
        <EuiButtonEmpty
          size="xs"
          flush="left"
          aria-expanded={isExpanded}
          onClick={() => setExpanded((expanded) => !expanded)}
          data-test-subj="streamsProcessingFlyoutStepProblemMessageToggle"
        >
          {isExpanded
            ? i18n.translate('xpack.streams.processingFlyout.stepResult.messageLess', {
                defaultMessage: 'Show less',
              })
            : i18n.translate('xpack.streams.processingFlyout.stepResult.messageMore', {
                defaultMessage: 'Show full message',
              })}
        </EuiButtonEmpty>
      ) : null}
    </>
  );
}

function Problem({ problem }: { problem: StepProblem }) {
  const { message, count, effect } = problem;
  // A record that carries on after the error is a warning. One that is lost is not.
  const Callout = effect === 'continued' ? KbnWarningCallout : KbnDangerCallout;
  return (
    <Callout
      size="s"
      title={i18n.translate('xpack.streams.processingFlyout.stepResult.problemTitle', {
        defaultMessage: '{count, plural, one {# record} other {# records}} failed, {effect}',
        values: { count, effect: PROBLEM_EFFECT_LABELS[effect] ?? effect },
      })}
      data-test-subj="streamsProcessingFlyoutStepProblem"
    >
      <ProblemMessage message={message} />
    </Callout>
  );
}

/**
 * What a processor did with the sampled records: how many it changed, left as they were, failed
 * on, skipped, dropped, never saw or made too large to preview, and the error most records hit, with the others behind a toggle.
 */
export function ProcessorStepResult({ result }: { result: StepSummary }) {
  const [isListExpanded, setListExpanded] = useState(false);
  const { counts, problems, fields } = result;
  const visibleProblems = isListExpanded ? problems : problems.slice(0, 1);
  const hiddenCount = problems.length - 1;

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="s"
      responsive={false}
      data-test-subj="streamsProcessingFlyoutStepResult"
    >
      <EuiFlexItem grow={false}>
        <EuiText size="xs">
          <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
            <Count
              count={counts.changed}
              iconType="check"
              color="success"
              tooltip={<ChangedTooltip count={counts.changed} fields={fields} />}
              testSubj="streamsProcessingFlyoutStepChanged"
            />
            {/* Not a success: a processor that changes nothing may be one that does not match. */}
            <Count
              count={counts.unchanged}
              iconType="dot"
              color="subdued"
              tooltip={i18n.translate('xpack.streams.processingFlyout.stepResult.unchanged', {
                defaultMessage:
                  '{count, plural, one {# sampled record} other {# sampled records}} went through this processor without a change',
                values: { count: counts.unchanged },
              })}
              testSubj="streamsProcessingFlyoutStepUnchanged"
            />
            <Count
              count={counts.failed}
              iconType="cross"
              color="danger"
              tooltip={i18n.translate('xpack.streams.processingFlyout.stepResult.failed', {
                defaultMessage:
                  'This processor failed on {count, plural, one {# sampled record} other {# sampled records}}',
                values: { count: counts.failed },
              })}
              testSubj="streamsProcessingFlyoutStepFailed"
            />
            <Count
              count={counts.skipped}
              iconType="filterIgnore"
              color="subdued"
              tooltip={i18n.translate('xpack.streams.processingFlyout.stepResult.skipped', {
                defaultMessage:
                  'The condition of this processor did not match {count, plural, one {# sampled record} other {# sampled records}}',
                values: { count: counts.skipped },
              })}
              testSubj="streamsProcessingFlyoutStepSkipped"
            />
            <Count
              count={counts.dropped}
              iconType="trash"
              color="danger"
              tooltip={i18n.translate('xpack.streams.processingFlyout.stepResult.dropped', {
                defaultMessage:
                  'This processor dropped {count, plural, one {# sampled record} other {# sampled records}}',
                values: { count: counts.dropped },
              })}
              testSubj="streamsProcessingFlyoutStepDropped"
            />
            <Count
              count={counts.not_run}
              iconType="linkSlash"
              color="subdued"
              tooltip={i18n.translate('xpack.streams.processingFlyout.stepResult.notRun', {
                defaultMessage:
                  '{count, plural, one {# sampled record} other {# sampled records}} did not reach this processor: an earlier one dropped {count, plural, one {it} other {them}}',
                values: { count: counts.not_run },
              })}
              testSubj="streamsProcessingFlyoutStepNotRun"
            />
            <Count
              count={counts.too_large}
              iconType="maximize"
              color="warning"
              tooltip={i18n.translate('xpack.streams.processingFlyout.stepResult.tooLarge', {
                defaultMessage:
                  'The output of {count, plural, one {# sampled record} other {# sampled records}} was too large to preview, so it is not known whether this processor changed {count, plural, one {it} other {them}}',
                values: { count: counts.too_large },
              })}
              testSubj="streamsProcessingFlyoutStepTooLarge"
            />
          </EuiFlexGroup>
        </EuiText>
      </EuiFlexItem>
      {visibleProblems.map((problem, index) => (
        <EuiFlexItem key={index} grow={false}>
          <Problem problem={problem} />
        </EuiFlexItem>
      ))}
      {hiddenCount > 0 ? (
        <EuiFlexItem grow={false}>
          <EuiFlexGroup responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                flush="left"
                onClick={() => setListExpanded((expanded) => !expanded)}
                data-test-subj="streamsProcessingFlyoutStepProblemsToggle"
              >
                {isListExpanded
                  ? i18n.translate('xpack.streams.processingFlyout.stepResult.problemsLess', {
                      defaultMessage: 'Show fewer errors',
                    })
                  : i18n.translate('xpack.streams.processingFlyout.stepResult.problemsMore', {
                      defaultMessage:
                        'Show {count, plural, one {# more error} other {# more errors}}',
                      values: { count: hiddenCount },
                    })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
}

/** Whether there is anything to show of a result: an answer without records has no counts. */
export const hasStepResult = (result: StepSummary | undefined): result is StepSummary =>
  result !== undefined && (result.total > 0 || result.problems.length > 0);

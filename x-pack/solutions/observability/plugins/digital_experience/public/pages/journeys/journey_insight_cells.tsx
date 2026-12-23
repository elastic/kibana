/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiIcon, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  isOutstandingShare,
  journeyShareRatio,
  type JourneyNodeRef,
} from '../../../common/journeys';
import { useFormatters } from '../../hooks/use_formatters';
import { ShareBar } from '../../components/bar_list';
import { formatDurationMs } from '../../utils/format_duration';
import { JourneyStepChip } from './journey_step_chip';
import type { JourneyNodeDescription } from './to_journey_chart';

export const SESSIONS_COLUMN = i18n.translate(
  'xpack.digitalExperience.journeys.insights.sessions',
  {
    defaultMessage: 'Sessions',
  }
);

export const JS_ERRORS_COLUMN = i18n.translate(
  'xpack.digitalExperience.journeys.problemPaths.jsErrors',
  { defaultMessage: 'JS errors' }
);

export const FRUSTRATION_COLUMN = i18n.translate(
  'xpack.digitalExperience.journeys.problemPaths.frustration',
  { defaultMessage: 'Frustration' }
);

export const SHOW_ACTION = i18n.translate('xpack.digitalExperience.journeys.insights.show', {
  defaultMessage: 'Show in the journey',
});

export const SHOW_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.journeys.insights.showDescription',
  { defaultMessage: 'Narrow the journey to these sessions' }
);

export const WATCH_ACTION = i18n.translate('xpack.digitalExperience.journeys.moves.watch', {
  defaultMessage: 'Watch sessions',
});

const MINUTE_MS = 60_000;

/** A time between steps: in seconds under a minute (in milliseconds under one), else in minutes. */
export const formatStepTime = (ms: number): string =>
  ms < MINUTE_MS
    ? formatDurationMs(ms)
    : i18n.translate('xpack.digitalExperience.journeys.insights.minutes', {
        defaultMessage: '{value, number, ::.0} min',
        values: { value: ms / MINUTE_MS },
      });

/**
 * A share of sessions that hit a signal, in the danger color and bold when it stands out from the
 * journey's share (`isOutstandingShare`), as a node's badge does, with how far above it as its hint.
 */
export function SignalShare({ share, baseline }: { share: number; baseline?: number }) {
  const { formatKpiPercent } = useFormatters();
  const text = formatKpiPercent(share);
  if (baseline === undefined || !isOutstandingShare(share, baseline)) {
    return <>{text}</>;
  }
  const hint =
    baseline > 0
      ? i18n.translate('xpack.digitalExperience.journeys.insights.standsOut', {
          defaultMessage: '{ratio}× the journey’s {baseline}',
          values: {
            ratio: journeyShareRatio(share, baseline).toFixed(1),
            baseline: formatKpiPercent(baseline),
          },
        })
      : i18n.translate('xpack.digitalExperience.journeys.insights.standsOutOfNone', {
          defaultMessage: 'The rest of the journey has none',
        });
  return (
    <EuiText
      size="s"
      color="danger"
      component="span"
      title={hint}
      aria-label={`${text}, ${hint}`}
      data-test-subj="digitalExperienceJourneysOutstandingShare"
    >
      <strong>{text}</strong>
    </EuiText>
  );
}

/** Steps as chips in time order, an arrow between each and the next. */
export function StepChips({
  nodes,
  describe,
}: {
  nodes: JourneyNodeRef[];
  describe: (node: JourneyNodeRef) => JourneyNodeDescription;
}) {
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" wrap responsive={false}>
      {nodes.map((node, index) => (
        <React.Fragment key={`${node.offset}:${node.id}`}>
          {index > 0 && (
            <EuiFlexItem grow={false}>
              <EuiIcon type="chevronSingleRight" size="s" color="subdued" aria-hidden={true} />
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false} css={{ minWidth: 0 }}>
            <JourneyStepChip description={describe(node)} />
          </EuiFlexItem>
        </React.Fragment>
      ))}
    </EuiFlexGroup>
  );
}

/** A value in words over a bar of its share of `total`. */
export function BarCell({
  text,
  value,
  total,
  color,
  label,
}: {
  text: string;
  value: number;
  total: number;
  color: string;
  label: string;
}) {
  return (
    <EuiFlexGroup direction="column" gutterSize="xs" css={{ width: '100%' }}>
      <EuiText size="xs">{text}</EuiText>
      <ShareBar value={value} total={total} color={color} label={label} />
    </EuiFlexGroup>
  );
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiText, useEuiTheme } from '@elastic/eui';
import {
  formatDuration,
  formatEventsRate,
} from '../../../../../services/unit_stats_client/format_stats';
import { STATS_STATUS } from '../../../../../services/unit_stats_client/types';
import { hasDestinationFailures } from '../../../../streams_layout/destinations/destination_failures';
import { useDestinationStats } from '../../../../unit_stats/state_management/use_stats_manager';
import { ACTIVITY_LINE_VARIANT, ActivityStatusLine } from '../activity/activity_status_line';
import { COMPONENT_WITH_ACTIVITY_KIND } from '../activity/component_with_activity_kind';
import { NoDataRate } from '../activity/no_data_rate';
import { NODE_ACTIVITY_NONE, getNodeActivityState } from '../activity/node_activity_state';
import { useNodeActivity } from '../activity/use_node_activity';
import { DestinationFailureIcon } from './destination_failure_icon';
import { getStatNumberStyles } from './node_card_styles';
import { StatsProblemIcon } from './stats_problem_icon';

interface DestinationNodeStatsProps {
  destinationId: string;
  /** False when no source feeds the destination in the saved unit. Nothing is requested then. */
  hasSavedSource: boolean;
}

/**
 * The footer of a destination node. Running shows the rate and the latency, for example
 * `8.1k/s · 175ms`. No data shows `0/s` and no latency. Loading, Waiting and Something went wrong
 * take the place of the numbers. A destination that no source feeds in the saved unit is not
 * requested at all, and has no data. It is its own component, so a stats update re-renders only
 * this row, and never the node or the graph. It always reserves its row, so the card does not
 * change size when the first result arrives.
 *
 * A destination that rejects what it is sent, such as refused credentials, has a short failure
 * badge in the row, whose popover shows the failures. The badge stays in the row, because a taller
 * card would overlap its neighbors on the Map. Stats that loaded only in part, with an error beside
 * real values, keep their numbers and add a partial icon. An old (`stale`) entry adds the stale icon.
 */
export function DestinationNodeStats({ destinationId, hasSavedSource }: DestinationNodeStatsProps) {
  const { euiTheme } = useEuiTheme();
  // No id registers nothing and reads nothing, so a destination with no saved source is not requested.
  const entry = useDestinationStats(hasSavedSource ? destinationId : undefined);
  const { status, error, isRunning, isNoData } = useNodeActivity({
    componentKind: COMPONENT_WITH_ACTIVITY_KIND.destination,
    id: destinationId,
    activity: hasSavedSource
      ? getNodeActivityState(entry, ({ eventsRate }) => ({ rate: eventsRate }))
      : NODE_ACTIVITY_NONE,
  });
  const failed = entry?.stats?.failed;
  const hasFailures =
    (isRunning || isNoData) && failed !== undefined && hasDestinationFailures(failed);

  return (
    <div
      data-test-subj="streamsCanvasDestinationStats"
      css={css`
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: ${euiTheme.size.xs};
        margin-top: ${euiTheme.size.xs};
        min-height: ${euiTheme.size.l};
      `}
    >
      {isRunning && (
        <>
          <EuiText
            size="xs"
            css={getStatNumberStyles(euiTheme)}
            data-test-subj="streamsCanvasDestinationRate"
          >
            {formatEventsRate(entry?.stats?.eventsRate ?? null)}
          </EuiText>
          <EuiText size="xs" css={getStatNumberStyles(euiTheme)} aria-hidden={true}>
            ·
          </EuiText>
          <EuiText
            size="xs"
            css={getStatNumberStyles(euiTheme)}
            data-test-subj="streamsCanvasDestinationLatency"
          >
            {formatDuration(entry?.stats?.latencyAverage ?? null)}
          </EuiText>
        </>
      )}
      {isNoData && <NoDataRate dataTestSubj="streamsCanvasDestinationRate" emphasized />}
      <ActivityStatusLine
        status={status}
        variant={ACTIVITY_LINE_VARIANT.dot}
        error={error}
        dataTestSubj="streamsCanvasDestinationStatus"
      />
      {hasFailures && failed && (
        <DestinationFailureIcon
          destinationId={destinationId}
          failed={failed}
          dataTestSubj="streamsCanvasDestinationFailures"
        />
      )}
      {entry?.status === STATS_STATUS.stale && (
        <StatsProblemIcon problem="stale" dataTestSubj="streamsCanvasDestinationStale" />
      )}
      {entry?.status === STATS_STATUS.ready && entry.error && (
        <StatsProblemIcon
          problem="partial"
          reason={entry.error.reason}
          dataTestSubj="streamsCanvasDestinationPartial"
        />
      )}
    </div>
  );
}

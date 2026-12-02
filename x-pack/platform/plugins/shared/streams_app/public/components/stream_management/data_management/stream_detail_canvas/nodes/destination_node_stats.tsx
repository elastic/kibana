/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  formatDuration,
  formatEventsRate,
} from '../../../../../services/unit_stats_client/format_stats';
import { hasDestinationFailures } from '../../../../streams_layout/destinations/destination_failures';
import { useDestinationStats } from '../../../../unit_stats/state_management/use_stats_manager';
import { DestinationFailureIcon } from './destination_failure_icon';
import { getStatNumberStyles } from './node_card_styles';
import { StatsProblemIcon } from './stats_problem_icon';

interface DestinationNodeStatsProps {
  destinationId: string;
  /** False when no source feeds the destination in the saved unit. Nothing is requested then. */
  hasSavedSource: boolean;
  indexCount?: number;
}

/**
 * The footer of a destination node: the rate and the latency, for example `8.1k/s | 175ms`. A value
 * that is missing shows a dash, and a rate of exactly 0 shows `0/s`. A destination with neither a
 * rate nor a latency shows `Data not flowing in` instead, and so does one that no source feeds in
 * the saved unit, which is not requested at all. It is its own component, so a stats
 * update re-renders only this row, and never the node or the graph. It always reserves its row, so
 * the card does not change size when the first result arrives. Until then, and when the stats could
 * not be loaded, it shows no numbers, so a load or a failure never looks like a measured value.
 *
 * A destination that rejects what it is sent, such as refused credentials, has a short failure
 * badge in the row, whose popover shows the failures, and it does not say `Data not flowing in`. The
 * badge stays in the row, because a taller card would overlap its neighbors on the Map. Stats that loaded
 * only in part, with an error beside real values, keep their numbers and add a partial icon. An
 * old (`stale`) entry shows only the stale icon, and an `error` entry only the error icon.
 */
export function DestinationNodeStats({
  destinationId,
  hasSavedSource,
  indexCount,
}: DestinationNodeStatsProps) {
  const { euiTheme } = useEuiTheme();
  // No id registers nothing and reads nothing, so a destination with no saved source is not requested.
  const entry = useDestinationStats(hasSavedSource ? destinationId : undefined);
  const hasValues =
    entry?.status === 'ready' || entry?.status === 'noData' || entry?.status === 'stale';
  const eventsRate = entry?.stats?.eventsRate ?? null;
  const latencyAverage = entry?.stats?.latencyAverage ?? null;
  const failed = entry?.stats?.failed;
  const hasFailures = hasValues && failed !== undefined && hasDestinationFailures(failed);
  // A destination that rejects what it is sent is not idle, so it does not say that no data flows.
  const isNotFlowing =
    !hasSavedSource ||
    (hasValues && !hasFailures && eventsRate === null && latencyAverage === null);

  return (
    <div
      data-test-subj="streamsCanvasDestinationStats"
      css={css`
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: ${euiTheme.size.xs} ${euiTheme.size.s};
        margin-top: ${euiTheme.size.xs};
        min-height: ${euiTheme.size.l};
      `}
    >
      {isNotFlowing && (
        <EuiText size="xs" color="subdued" data-test-subj="streamsCanvasDestinationNotFlowing">
          {i18n.translate('xpack.streams.canvas.destinationNode.notFlowingStatus', {
            defaultMessage: 'Data not flowing in',
          })}
        </EuiText>
      )}
      {hasValues && !isNotFlowing && (
        <>
          <EuiText
            size="xs"
            color="subdued"
            css={getStatNumberStyles(euiTheme)}
            data-test-subj="streamsCanvasDestinationRate"
          >
            {formatEventsRate(eventsRate)}
          </EuiText>
          <EuiText
            size="xs"
            color="subdued"
            data-test-subj="streamsCanvasDestinationLatency"
            // The border divides the rate and the latency, so no separator character is needed.
            css={[
              getStatNumberStyles(euiTheme),
              css`
                padding-inline-start: ${euiTheme.size.s};
                border-inline-start: ${euiTheme.border.width.thin} solid
                  ${euiTheme.colors.borderBaseSubdued};
              `,
            ]}
          >
            {formatDuration(latencyAverage)}
          </EuiText>
        </>
      )}
      {hasFailures && failed && (
        <DestinationFailureIcon
          destinationId={destinationId}
          failed={failed}
          dataTestSubj="streamsCanvasDestinationFailures"
        />
      )}
      {entry?.status === 'stale' && (
        <StatsProblemIcon problem="stale" dataTestSubj="streamsCanvasDestinationStale" />
      )}
      {entry?.status === 'error' && entry.error && (
        <StatsProblemIcon
          problem="error"
          reason={entry.error.reason}
          dataTestSubj="streamsCanvasDestinationError"
        />
      )}
      {entry?.status === 'ready' && entry.error && (
        <StatsProblemIcon
          problem="partial"
          reason={entry.error.reason}
          dataTestSubj="streamsCanvasDestinationPartial"
        />
      )}
      {typeof indexCount === 'number' && indexCount > 0 && (
        <EuiText
          size="xs"
          color="subdued"
          data-test-subj="streamsCanvasDestinationIndexCount"
          // Pushed to the right edge, so the rate and latency sit on the left and the row uses the width.
          css={[
            getStatNumberStyles(euiTheme),
            css`
              margin-left: auto;
              white-space: nowrap;
            `,
          ]}
        >
          {i18n.translate('xpack.streams.canvas.destinationNode.indexCount', {
            defaultMessage: '{indexCount, plural, one {# index} other {# indices}}',
            values: { indexCount },
          })}
        </EuiText>
      )}
    </div>
  );
}

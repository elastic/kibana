/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiText, useEuiTheme } from '@elastic/eui';
import { formatEventsRate } from '../../../../../services/unit_stats_client/format_stats';
import { STATS_STATUS } from '../../../../../services/unit_stats_client/types';
import { useSourceStats } from '../../../../unit_stats/state_management/use_stats_manager';
import { LIVENESS_STATE } from '../../../../unit_stats/unit_health/unit_health_stream';
import { useUnitHealth } from '../../../../unit_stats/unit_health/unit_health_provider';
import {
  getSourceAuthFailure,
  hasSourceAuthFailures,
} from '../../../../streams_layout/sources/source_failures';
import { ACTIVITY_LINE_VARIANT, ActivityStatusLine } from '../activity/activity_status_line';
import { COMPONENT_WITH_ACTIVITY_KIND } from '../activity/component_with_activity_kind';
import { NoDataRate } from '../activity/no_data_rate';
import { getNodeActivityState } from '../activity/node_activity_state';
import { useNodeActivity } from '../activity/use_node_activity';
import { AuthFailuresBadge } from './auth_failures_badge';
import { getStatNumberStyles } from './node_card_styles';
import { StatsProblemIcon } from './stats_problem_icon';

interface SourceNodeStatsProps {
  sourceId: string;
}

/**
 * The footer of a source node: the rate of the items it accepts, or `0/s` when it has none, and
 * Loading, Waiting or Something went wrong in place of the rate. A source that accepts nothing but
 * gets requests that fail authentication or authorization is not idle: it shows `0/s` with a badge
 * for the failures, and never Waiting. It is its own component, so a stats update re-renders only
 * this row, and never the node or the graph. It always reserves its row, so the card does not
 * change size when the first result arrives. The status of a source does not depend on the health
 * of the unit: the ingest collector counts it, apart from the unit. While the unit is down, a
 * source that has data adds a warning that the data is not processed. A source with no data adds
 * nothing.
 */
export function SourceNodeStats({ sourceId }: SourceNodeStatsProps) {
  const { euiTheme } = useEuiTheme();
  const entry = useSourceStats(sourceId);
  const activity = getNodeActivityState(entry, ({ acceptedRate, requests }) => ({
    rate: acceptedRate,
    isRejecting: hasSourceAuthFailures(requests.failed),
  }));
  const { status, error, isRunning, isNoData } = useNodeActivity({
    componentKind: COMPONENT_WITH_ACTIVITY_KIND.source,
    id: sourceId,
    activity,
  });
  const isUnitDown = useUnitHealth() === LIVENESS_STATE.down;
  const failed = entry?.stats?.requests.failed;
  const hasFailures =
    (isRunning || isNoData) && failed !== undefined && hasSourceAuthFailures(failed);

  return (
    <div
      data-test-subj="streamsCanvasSourceStats"
      css={css`
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: ${euiTheme.size.xs} ${euiTheme.size.s};
        margin-top: ${euiTheme.size.xs};
        min-height: ${euiTheme.size.l};
      `}
    >
      {isRunning && (
        <EuiText
          size="xs"
          css={getStatNumberStyles(euiTheme)}
          data-test-subj="streamsCanvasSourceRate"
        >
          {formatEventsRate(entry?.stats?.acceptedRate ?? null)}
        </EuiText>
      )}
      {isNoData && <NoDataRate dataTestSubj="streamsCanvasSourceRate" emphasized />}
      <ActivityStatusLine
        status={status}
        variant={ACTIVITY_LINE_VARIANT.dot}
        error={error}
        dataTestSubj="streamsCanvasSourceStatus"
      />
      {isRunning && isUnitDown && (
        <StatsProblemIcon problem="unitDown" dataTestSubj="streamsCanvasSourceUnitDown" />
      )}
      {hasFailures && (
        <AuthFailuresBadge
          failure={getSourceAuthFailure(failed)}
          dataTestSubj="streamsCanvasSourceFailures"
        />
      )}
      {entry?.status === STATS_STATUS.stale && (
        <StatsProblemIcon problem="stale" dataTestSubj="streamsCanvasSourceStale" />
      )}
      {entry?.status === STATS_STATUS.ready && entry.error && (
        <StatsProblemIcon
          problem="partial"
          reason={entry.error.reason}
          dataTestSubj="streamsCanvasSourcePartial"
        />
      )}
    </div>
  );
}

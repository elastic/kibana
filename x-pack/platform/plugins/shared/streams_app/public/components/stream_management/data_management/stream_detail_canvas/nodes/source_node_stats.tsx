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
import { useUnitHealth } from '../../../../unit_stats/unit_health/unit_health_provider';
import {
  ACTIVITY_NODE_KIND,
  ACTIVITY_STATUS,
  deriveActivityStatus,
} from '../activity/activity_status';
import { ACTIVITY_LINE_VARIANT, ActivityStatusLine } from '../activity/activity_status_line';
import { NODE_ACTIVITY_STATE, readEntryActivity } from '../activity/node_activity_state';
import { NEW_COMPONENT_KIND } from '../activity/new_components';
import { useIsNewComponent } from '../activity/use_is_new_component';
import { getStatNumberStyles } from './node_card_styles';
import { StatsProblemIcon } from './stats_problem_icon';

interface SourceNodeStatsProps {
  sourceId: string;
}

/**
 * The footer of a source node: the rate of the items it accepts, or `0/s` when it has none, and
 * Loading, Waiting or Something went wrong in place of the rate. It is its own component, so a
 * stats update re-renders only this row, and never the node or the graph. It always reserves its
 * row, so the card does not change size when the first result arrives. The status of a source does
 * not depend on the health of the unit: the ingest collector counts it, apart from the unit.
 */
export function SourceNodeStats({ sourceId }: SourceNodeStatsProps) {
  const { euiTheme } = useEuiTheme();
  const entry = useSourceStats(sourceId);
  const health = useUnitHealth();
  const isNew = useIsNewComponent(NEW_COMPONENT_KIND.source, sourceId);
  const activity = readEntryActivity(entry, ({ acceptedRate }) => acceptedRate);
  const status = deriveActivityStatus({
    nodeKind: ACTIVITY_NODE_KIND.source,
    health,
    activity,
    isNew,
  });
  const isRunning = status === ACTIVITY_STATUS.running;
  const showsRate = isRunning || status === ACTIVITY_STATUS.noData;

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
      {showsRate ? (
        <EuiText
          size="xs"
          color={isRunning ? 'default' : 'subdued'}
          css={getStatNumberStyles(euiTheme)}
          data-test-subj="streamsCanvasSourceRate"
        >
          {formatEventsRate(isRunning ? (entry?.stats?.acceptedRate ?? null) : 0)}
        </EuiText>
      ) : (
        <ActivityStatusLine
          status={status}
          variant={ACTIVITY_LINE_VARIANT.dot}
          error={activity.state === NODE_ACTIVITY_STATE.error ? activity : undefined}
          dataTestSubj="streamsCanvasSourceStatus"
        />
      )}
      {entry?.status === STATS_STATUS.stale && (
        <StatsProblemIcon problem="stale" dataTestSubj="streamsCanvasSourceStale" />
      )}
    </div>
  );
}

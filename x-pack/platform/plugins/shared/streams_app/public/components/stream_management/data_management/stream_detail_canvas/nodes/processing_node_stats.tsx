/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { css } from '@emotion/react';
import { EuiFlexGroup, EuiFlexItem, EuiText, useEuiTheme } from '@elastic/eui';
import {
  getSlotProcessorIds,
  processingNodeId,
  type ProcessingNodeRef,
} from '../../../../../services/unit_graph';
import { isSlotSaved } from '../../../../../services/unit_processing';
import {
  formatDuration,
  formatEventsRate,
} from '../../../../../services/unit_stats_client/format_stats';
import { SLOT_STATS_STATUS } from '../../../../unit_stats/state_management/get_slot_stats';
import { useSlotStats } from '../../../../unit_stats/state_management/use_stats_manager';
import { useUnitHealth } from '../../../../unit_stats/unit_health/unit_health_provider';
import {
  ACTIVITY_NODE_KIND,
  ACTIVITY_STATUS,
  deriveActivityStatus,
} from '../activity/activity_status';
import { ACTIVITY_LINE_VARIANT, ActivityStatusLine } from '../activity/activity_status_line';
import { NODE_ACTIVITY_STATE, readSlotActivity } from '../activity/node_activity_state';
import { NEW_COMPONENT_KIND } from '../activity/new_components';
import { useIsNewComponent } from '../activity/use_is_new_component';
import { useCanvasPersistedUnit, useCanvasUnitDefinition } from '../state_management';
import { StatsProblemIcon } from './stats_problem_icon';

interface ProcessingNodeStatsProps {
  slot: ProcessingNodeRef;
}

/**
 * The stats of a processing node. Running shows two lines: the records per second that reach the
 * slot, and the time a record spends in it. No data shows `0/s` and no time. Loading, Waiting and
 * Something went wrong show a short status in place of the numbers. It is its own component, so a
 * stats update re-renders only this part. It reads the saved unit, because the stats describe what
 * is deployed. A slot with no saved processors, such as a route that unsaved edits moved to another
 * position, shows nothing until the unit is saved, because there is nothing to measure.
 */
export function ProcessingNodeStats({ slot }: ProcessingNodeStatsProps) {
  const { euiTheme } = useEuiTheme();
  const savedUnit = useCanvasPersistedUnit();
  const stagedUnit = useCanvasUnitDefinition();
  const health = useUnitHealth();
  const isNew = useIsNewComponent(NEW_COMPONENT_KIND.slot, processingNodeId(slot));
  const processorIds = useMemo(
    () => (isSlotSaved(savedUnit, stagedUnit, slot) ? getSlotProcessorIds(savedUnit, slot) : []),
    [savedUnit, stagedUnit, slot]
  );
  const stats = useSlotStats({ ref: slot, processorIds });
  const activity = readSlotActivity(stats, processorIds.length > 0);
  const status =
    activity &&
    deriveActivityStatus({
      nodeKind: ACTIVITY_NODE_KIND.unitComponent,
      health,
      activity,
      isNew,
    });
  const isRunning = status === ACTIVITY_STATUS.running;
  const isNoData = status === ACTIVITY_STATUS.noData;
  const staleIcon = stats.status === SLOT_STATS_STATUS.stale && (
    <EuiFlexItem grow={false}>
      <StatsProblemIcon problem="stale" dataTestSubj="streamsCanvasProcessingNodeStale" />
    </EuiFlexItem>
  );

  return (
    <div
      data-test-subj="streamsCanvasProcessingNodeStats"
      css={css`
        display: flex;
        flex-direction: column;
        justify-content: center;
        min-height: ${euiTheme.size.xl};
      `}
    >
      {status && !isRunning && !isNoData && (
        <ActivityStatusLine
          status={status}
          variant={ACTIVITY_LINE_VARIANT.compact}
          error={activity.state === NODE_ACTIVITY_STATE.error ? activity : undefined}
          dataTestSubj="streamsCanvasProcessingNodeStatus"
        />
      )}
      {isNoData && (
        <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued" data-test-subj="streamsCanvasProcessingNodeRate">
              {formatEventsRate(0)}
            </EuiText>
          </EuiFlexItem>
          {staleIcon}
        </EuiFlexGroup>
      )}
      {isRunning && (
        <>
          <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" data-test-subj="streamsCanvasProcessingNodeRate">
                {formatEventsRate(stats.eventsRate)}
              </EuiText>
            </EuiFlexItem>
            {staleIcon}
          </EuiFlexGroup>
          <EuiText size="xs" color="subdued" data-test-subj="streamsCanvasProcessingNodeDuration">
            {formatDuration(stats.durationAverage)}
          </EuiText>
        </>
      )}
    </div>
  );
}

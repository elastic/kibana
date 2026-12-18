/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import type { BulkActionsConfig } from '@kbn/response-ops-alerts-table/types';
import { useKibana } from '../../../../../common/lib/kibana';
import { useUserPrivileges } from '../../../../../common/components/user_privileges';
import { useInvestigateInTimeline } from '../../../../../common/hooks/timeline/use_investigate_in_timeline';
import { buildAlertsKqlFilter } from '../../../../components/alerts_table/actions';
import { ACTION_INVESTIGATE_IN_TIMELINE } from '../../../../components/alerts_table/translations';
import type { BulkAttackActionItems } from '../types';
import { extractRelatedDetectionAlertIds } from '../utils/extract_related_detection_alert_ids';
import { extractAttackTimestamps } from '../utils/extract_attack_timestamps';
import { getAttacksTimeRange } from '../utils/get_attacks_time_range';
import { AttacksEventTypes } from '../../../../../common/lib/telemetry';
import type { AttacksActionTelemetrySource } from '../../../../../common/lib/telemetry';
import { ATTACK_INVESTIGATE_IN_TIMELINE_ACTION_ID } from '../../../../../common/constants/action_ids';

export interface UseBulkAttackInvestigateInTimelineItemsProps {
  /** Optional callback to close the popover after triggering action */
  closePopover?: () => void;
  /** Source of the action for telemetry */
  telemetrySource?: AttacksActionTelemetrySource;
}

/**
 * Hook that provides bulk action items for investigating attacks in Timeline.
 */
export const useBulkAttackInvestigateInTimelineItems = ({
  closePopover,
  telemetrySource,
}: UseBulkAttackInvestigateInTimelineItemsProps = {}): BulkAttackActionItems => {
  const { investigateInTimeline } = useInvestigateInTimeline({ entryPoint: null });
  const {
    timelinePrivileges: { read: canUseTimeline },
  } = useUserPrivileges();
  const {
    services: { telemetry },
  } = useKibana();

  const onInvestigateInTimelineClick = useCallback<Required<BulkActionsConfig>['onClick']>(
    async (alertItems) => {
      const alertIds = extractRelatedDetectionAlertIds(alertItems);
      const alertIdFilters = buildAlertsKqlFilter('_id', alertIds);

      if (telemetrySource) {
        telemetry.reportEvent(AttacksEventTypes.TimelineInvestigationOpened, {
          source: telemetrySource,
        });
      }

      investigateInTimeline({
        filters: alertIdFilters,
        timeRange: getAttacksTimeRange(extractAttackTimestamps(alertItems)),
      });
      closePopover?.();
    },
    [closePopover, investigateInTimeline, telemetrySource, telemetry]
  );

  const items = useMemo<BulkActionsConfig[]>(
    () =>
      canUseTimeline
        ? [
            {
              name: ACTION_INVESTIGATE_IN_TIMELINE,
              label: ACTION_INVESTIGATE_IN_TIMELINE,
              key: ATTACK_INVESTIGATE_IN_TIMELINE_ACTION_ID,
              'data-test-subj': 'attack-investigate-in-timeline-action-item',
              disableOnQuery: true,
              onClick: onInvestigateInTimelineClick,
            },
          ]
        : [],
    [canUseTimeline, onInvestigateInTimelineClick]
  );

  return useMemo(
    () => ({
      items,
      panels: [],
    }),
    [items]
  );
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { difference, intersection, union } from 'lodash';
import React, { memo, useCallback, useMemo } from 'react';

import type { TimelineItem } from '@kbn/securitysolution-timeline-common';
import { ALERT_WORKFLOW_ASSIGNEE_IDS } from '@kbn/rule-data-utils';

import type { AlertAssigneesTarget } from '../../../containers/alert_assignees/api';
import type { SetAlertAssigneesFunc } from './use_set_alert_assignees';
import type { AssigneesApplyPanelProps } from '../../assignees/assignees_apply_panel';
import { AssigneesApplyPanel } from '../../assignees/assignees_apply_panel';

export interface BulkAlertAssigneesPanelComponentProps {
  alertItems: TimelineItem[];
  /** The alerts to update. Omit it to update the alert items. */
  target?: AlertAssigneesTarget;
  setIsLoading: (isLoading: boolean) => void;
  refresh?: () => void;
  clearSelection?: () => void;
  closePopoverMenu: () => void;
  onSubmit: SetAlertAssigneesFunc;
}
const BulkAlertAssigneesPanelComponent: React.FC<BulkAlertAssigneesPanelComponentProps> = ({
  alertItems,
  target,
  refresh,
  setIsLoading,
  clearSelection,
  closePopoverMenu,
  onSubmit,
}) => {
  const resolvedTarget = useMemo<AlertAssigneesTarget>(
    () => target ?? { ids: alertItems.map((item) => item._id) },
    [alertItems, target]
  );
  const { assignedUserIds, mixedUserIds } = useMemo(() => {
    const assigneesByAlert = alertItems.map(
      (item) => item.data.find((data) => data.field === ALERT_WORKFLOW_ASSIGNEE_IDS)?.value ?? []
    );
    // A query also matches unloaded alerts, so no assignee is known to be on every alert
    const commonUserIds = 'query' in resolvedTarget ? [] : intersection(...assigneesByAlert);
    return {
      assignedUserIds: commonUserIds,
      mixedUserIds: difference(union(...assigneesByAlert), commonUserIds),
    };
  }, [alertItems, resolvedTarget]);

  const onSuccess = useCallback(() => {
    if (refresh) refresh();
    if (clearSelection) clearSelection();
  }, [clearSelection, refresh]);

  const handleApplyAssignees = useCallback<AssigneesApplyPanelProps['onApply']>(
    async (assignees) => {
      closePopoverMenu();
      if (onSubmit) {
        closePopoverMenu();
        await onSubmit(assignees, resolvedTarget, onSuccess, setIsLoading);
      }
    },
    [closePopoverMenu, onSubmit, onSuccess, resolvedTarget, setIsLoading]
  );

  return (
    <div data-test-subj="alert-assignees-selectable-menu">
      <AssigneesApplyPanel
        assignedUserIds={assignedUserIds}
        mixedUserIds={mixedUserIds}
        onApply={handleApplyAssignees}
      />
    </div>
  );
};

export const BulkAlertAssigneesPanel = memo(BulkAlertAssigneesPanelComponent);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiContextMenuItem } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import { CONTEXT_ENGINE_UI_EBT } from '../../../common/telemetry';

export interface UseAutomationRowMenuItemsParams {
  editHref: string;
  isReadOnly: boolean;
  isBusy: boolean;
  /** Whether the row can be deleted: it is not a managed automation. Defaults to `!isReadOnly`. */
  canDelete?: boolean;
  /** Offered when set: the row runs on a schedule the user may change. */
  onChangeSchedule?: () => void;
  onCloseMenu: () => void;
  onPreview: () => void;
  onDelete: () => void;
}

export const useAutomationRowMenuItems = ({
  editHref,
  isReadOnly,
  isBusy,
  canDelete = !isReadOnly,
  onChangeSchedule,
  onCloseMenu,
  onPreview,
  onDelete,
}: UseAutomationRowMenuItemsParams): React.ReactElement[] => {
  return useMemo(() => {
    const items: React.ReactElement[] = [];

    if (onChangeSchedule) {
      items.push(
        <EuiContextMenuItem
          key="schedule"
          icon="clock"
          disabled={isBusy}
          data-test-subj="contextChangeScheduleButton"
          onClick={() => {
            onCloseMenu();
            onChangeSchedule();
          }}
        >
          {i18n.translate('xpack.contextEngine.aiIndexDetail.automations.changeScheduleAction', {
            defaultMessage: 'Change schedule',
          })}
        </EuiContextMenuItem>
      );
    }

    items.push(
      <EuiContextMenuItem
        key="view"
        icon="eye"
        data-test-subj="contextPreviewWorkflowButton"
        {...getEbtProps({
          element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageAutomationsPanel,
          action: CONTEXT_ENGINE_UI_EBT.action.automations.PREVIEW_WORKFLOW,
        })}
        onClick={() => {
          onCloseMenu();
          onPreview();
        }}
      >
        {i18n.translate('xpack.contextEngine.aiIndexDetail.automations.viewAction', {
          defaultMessage: 'View',
        })}
      </EuiContextMenuItem>
    );

    if (!isReadOnly) {
      items.push(
        <EuiContextMenuItem
          key="edit"
          icon="workflow"
          href={editHref}
          external
          data-test-subj="contextOpenWorkflowButton"
          {...getEbtProps({
            element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageAutomationsPanel,
            action: CONTEXT_ENGINE_UI_EBT.action.automations.OPEN_WORKFLOW,
          })}
          onClick={onCloseMenu}
        >
          {i18n.translate('xpack.contextEngine.aiIndexDetail.automations.editAction', {
            defaultMessage: 'Open in Workflows',
          })}
        </EuiContextMenuItem>
      );
    }
    if (canDelete) {
      items.push(
        <EuiContextMenuItem
          key="delete"
          icon="trash"
          disabled={isBusy}
          data-test-subj="contextRemoveAutomationButton"
          {...getEbtProps({
            element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageAutomationsPanel,
            action: CONTEXT_ENGINE_UI_EBT.action.automations.REMOVE,
          })}
          onClick={() => {
            onCloseMenu();
            onDelete();
          }}
        >
          {i18n.translate('xpack.contextEngine.aiIndexDetail.automations.deleteAction', {
            defaultMessage: 'Delete',
          })}
        </EuiContextMenuItem>
      );
    }

    return items;
  }, [canDelete, editHref, isBusy, isReadOnly, onChangeSchedule, onCloseMenu, onDelete, onPreview]);
};

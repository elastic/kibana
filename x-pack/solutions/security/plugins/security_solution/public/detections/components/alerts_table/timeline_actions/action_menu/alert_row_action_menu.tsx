/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiContextMenu } from '@elastic/eui';
import type {
  EuiContextMenuPanelDescriptor,
  EuiContextMenuPanelItemDescriptor,
} from '@elastic/eui';
import React, { useMemo } from 'react';
import {
  withActionIcons,
  withGroupSeparators,
  withStatusDotIcons,
} from '../../../../../common/utils/action_menu_items';
import {
  ACTION_ICONS_BY_ID,
  ALERT_STATUS_ICON_COLORS,
} from '../../../../../common/utils/action_icons';

/** Subset of AlertRowActionMenuProps needed to derive the visible groups. */
export interface AlertRowActionGroupsProps {
  addToCaseItems: EuiContextMenuPanelItemDescriptor[];
  addToChatItems: EuiContextMenuPanelItemDescriptor[];
  alertAssigneeItems: EuiContextMenuPanelItemDescriptor[];
  alertTagItems: EuiContextMenuPanelItemDescriptor[];
  canCreateEndpointEventFilters: boolean;
  eventFilterItems: EuiContextMenuPanelItemDescriptor[];
  exceptionItems: EuiContextMenuPanelItemDescriptor[];
  hasAgent: boolean;
  isAlert: boolean;
  osqueryItems: EuiContextMenuPanelItemDescriptor[];
  removeFromCaseItems?: EuiContextMenuPanelItemDescriptor[];
  runAlertWorkflowItems: EuiContextMenuPanelItemDescriptor[];
  runDocumentWorkflowItems: EuiContextMenuPanelItemDescriptor[];
  statusItems: EuiContextMenuPanelItemDescriptor[];
  viewTrailItems?: EuiContextMenuPanelItemDescriptor[];
}

/**
 * Returns the raw action groups for the alert-row Take Action menu.
 * Used by the menu component and the parent to guarantee `hasItems` and the rendered
 * groups always agree.
 */
export const getAlertRowActionGroups = ({
  addToCaseItems,
  addToChatItems,
  alertAssigneeItems,
  alertTagItems,
  canCreateEndpointEventFilters,
  eventFilterItems,
  exceptionItems,
  hasAgent,
  isAlert,
  osqueryItems,
  removeFromCaseItems = [],
  runAlertWorkflowItems,
  runDocumentWorkflowItems,
  statusItems,
  viewTrailItems = [],
}: AlertRowActionGroupsProps): EuiContextMenuPanelItemDescriptor[][] => {
  const caseItems = [...addToCaseItems, ...removeFromCaseItems];
  const alertManagementItems = [...alertAssigneeItems, ...caseItems, ...alertTagItems];
  const responseActionItems = [
    ...(isAlert ? runAlertWorkflowItems : runDocumentWorkflowItems),
    ...(hasAgent ? osqueryItems : []),
  ];
  return isAlert
    ? [
        statusItems,
        alertManagementItems,
        exceptionItems,
        responseActionItems,
        [...viewTrailItems, ...addToChatItems],
      ]
    : [
        [],
        caseItems,
        canCreateEndpointEventFilters ? eventFilterItems : [],
        responseActionItems,
        [],
      ];
};

interface AlertRowActionMenuProps extends AlertRowActionGroupsProps {
  panels: EuiContextMenuPanelDescriptor[];
}

export const AlertRowActionMenu = ({
  addToCaseItems,
  addToChatItems,
  alertAssigneeItems,
  alertTagItems,
  canCreateEndpointEventFilters,
  eventFilterItems,
  exceptionItems,
  hasAgent,
  isAlert,
  osqueryItems,
  panels,
  removeFromCaseItems,
  runAlertWorkflowItems,
  runDocumentWorkflowItems,
  statusItems,
  viewTrailItems,
}: AlertRowActionMenuProps) => {
  const items = useMemo(() => {
    const [statusRaw, ...restGroups] = getAlertRowActionGroups({
      addToCaseItems,
      addToChatItems,
      alertAssigneeItems,
      alertTagItems,
      canCreateEndpointEventFilters,
      eventFilterItems,
      exceptionItems,
      hasAgent,
      isAlert,
      osqueryItems,
      removeFromCaseItems,
      runAlertWorkflowItems,
      runDocumentWorkflowItems,
      statusItems,
      viewTrailItems,
    });

    return withActionIcons(
      withGroupSeparators([withStatusDotIcons(statusRaw, ALERT_STATUS_ICON_COLORS), ...restGroups]),
      ACTION_ICONS_BY_ID
    );
  }, [
    addToCaseItems,
    addToChatItems,
    alertAssigneeItems,
    alertTagItems,
    canCreateEndpointEventFilters,
    eventFilterItems,
    exceptionItems,
    hasAgent,
    isAlert,
    osqueryItems,
    removeFromCaseItems,
    runAlertWorkflowItems,
    runDocumentWorkflowItems,
    statusItems,
    viewTrailItems,
  ]);

  const menuPanels = useMemo<EuiContextMenuPanelDescriptor[]>(
    () => [{ id: 0, items }, ...panels],
    [items, panels]
  );

  return (
    <EuiContextMenu initialPanelId={0} panels={menuPanels} data-test-subj="actions-context-menu" />
  );
};

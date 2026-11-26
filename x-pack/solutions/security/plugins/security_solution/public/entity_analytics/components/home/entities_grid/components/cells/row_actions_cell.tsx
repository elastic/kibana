/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { i18n } from '@kbn/i18n';
import { ADD_TO_CASE } from '@kbn/response-ops-alerts-table/translations';
import {
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
  EuiToolTip,
} from '@elastic/eui';
import { useAllEntitiesOptions } from '../../../../../prototype/all_entities_options';
import type { Row } from '../../common';

/** Takes its color from the button, so it follows the theme without reading it per row. */
export const GraphIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M13 15C12.0683 15 11.2877 14.3623 11.0654 13.5L8.5 13.5C7.94772 13.5 7.5 13.0523 7.5 12.5L7.5 8.5L4.93457 8.5C4.71235 9.36232 3.93171 10 3 10C1.89543 10 1 9.10457 1 8C1 6.89543 1.89543 6 3 6C3.93171 6 4.71235 6.63768 4.93457 7.5L7.5 7.5L7.5 3.5C7.5 2.94772 7.94772 2.5 8.5 2.5L11.0654 2.5C11.2877 1.63768 12.0683 1 13 1C14.1046 1 15 1.89543 15 3C15 4.10457 14.1046 5 13 5C12.0683 5 11.2877 4.36232 11.0654 3.5L8.5 3.5L8.5 12.5L11.0654 12.5C11.2877 11.6377 12.0683 11 13 11C14.1046 11 15 11.8954 15 13C15 14.1046 14.1046 15 13 15ZM13 4C13.5523 4 14 3.55229 14 3C14 2.44772 13.5523 2 13 2C12.4477 2 12 2.44772 12 3C12 3.55229 12.4477 4 13 4ZM3 9C3.55229 9 4 8.55229 4 8C4 7.44772 3.55229 7 3 7C2.44772 7 2 7.44772 2 8C2 8.55228 2.44772 9 3 9ZM13 14C13.5523 14 14 13.5523 14 13C14 12.4477 13.5523 12 13 12C12.4477 12 12 12.4477 12 13C12 13.5523 12.4477 14 13 14Z"
      fillRule="evenodd"
      clipRule="evenodd"
      fill="currentColor"
    />
  </svg>
);

const i18nStrings = {
  investigateInTimeline: i18n.translate(
    'xpack.securitySolution.entityAnalytics.home.rowActions.investigateInTimelineTooltip',
    { defaultMessage: 'Investigate in timeline' }
  ),
  openEntityGraph: i18n.translate(
    'xpack.securitySolution.entityAnalytics.home.rowActions.openEntityGraphTooltip',
    { defaultMessage: 'Open entity graph' }
  ),
  investigateInRiskGraph: i18n.translate(
    'xpack.securitySolution.entityAnalytics.home.rowActions.investigateInRiskGraphTooltip',
    { defaultMessage: 'Investigate in risk graph' }
  ),
  moreActions: i18n.translate(
    'xpack.securitySolution.entityAnalytics.home.rowActions.moreActionsTooltip',
    { defaultMessage: 'More actions' }
  ),
  addToChat: i18n.translate(
    'xpack.securitySolution.entityAnalytics.home.rowActions.addToChatLabel',
    { defaultMessage: 'Add to chat' }
  ),
  pinToSideMenu: i18n.translate(
    'xpack.securitySolution.entityAnalytics.home.rowActions.pinToSideMenuTooltip',
    { defaultMessage: 'Pin to side menu' }
  ),
  unpinFromSideMenu: i18n.translate(
    'xpack.securitySolution.entityAnalytics.home.rowActions.unpinFromSideMenuTooltip',
    { defaultMessage: 'Unpin from side menu' }
  ),
};

export interface RowActions {
  /** Absent when the user lacks Timeline read privileges, which hides the item. */
  onInvestigateInTimeline?: (row: Row) => void;
  onOpenEntityGraph: (row: Row) => void;
  /** Absent when the agent chat is unavailable, which hides the item. */
  onAddToChat?: (row: Row) => void;
  /** Absent when attaching to cases is unavailable, which hides the item. */
  onAddToCase?: (row: Row) => void;
  /** Absent when the row can't be pinned to the navigation, which hides the item. */
  onTogglePin?: (row: Row) => void;
  getIsPinned?: (row: Row) => boolean;
}

interface RowActionsCellProps {
  onInvestigateInTimeline?: () => void;
  onOpenEntityGraph: () => void;
  onAddToChat?: () => void;
  onAddToCase?: () => void;
  onTogglePin?: () => void;
  isPinned?: boolean;
}

export const RowActionsCell: React.FC<RowActionsCellProps> = ({
  onInvestigateInTimeline,
  onOpenEntityGraph,
  onAddToChat,
  onAddToCase,
  onTogglePin,
  isPinned = false,
}) => {
  const [isMoreActionsOpen, setIsMoreActionsOpen] = useState(false);
  const { neutralPinnedIcon, riskGraphActionLabel } = useAllEntitiesOptions();
  const graphLabel = riskGraphActionLabel
    ? i18nStrings.investigateInRiskGraph
    : i18nStrings.openEntityGraph;
  const moreActionsButton = (
    <EuiToolTip content={i18nStrings.moreActions} disableScreenReaderOutput>
      <EuiButtonIcon
        data-test-subj="eaGridRowActionsButton"
        iconType="boxesVertical"
        aria-label={i18nStrings.moreActions}
        color="text"
        size="xs"
        onClick={() => setIsMoreActionsOpen((prev) => !prev)}
      />
    </EuiToolTip>
  );

  const pinLabel = isPinned ? i18nStrings.unpinFromSideMenu : i18nStrings.pinToSideMenu;

  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      {onTogglePin && (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={pinLabel} disableScreenReaderOutput>
            <EuiButtonIcon
              data-test-subj="eaGridRowTogglePin"
              iconType={isPinned ? 'pinFilled' : 'pin'}
              aria-label={pinLabel}
              aria-pressed={isPinned}
              color={isPinned && !neutralPinnedIcon ? 'primary' : 'text'}
              size="xs"
              onClick={onTogglePin}
            />
          </EuiToolTip>
        </EuiFlexItem>
      )}
      {onInvestigateInTimeline && (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={i18nStrings.investigateInTimeline} disableScreenReaderOutput>
            <EuiButtonIcon
              data-test-subj="eaGridRowInvestigateInTimeline"
              iconType="timeline"
              aria-label={i18nStrings.investigateInTimeline}
              color="text"
              size="xs"
              onClick={onInvestigateInTimeline}
            />
          </EuiToolTip>
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <EuiToolTip content={graphLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            data-test-subj="eaGridRowOpenEntityGraph"
            iconType={GraphIcon}
            aria-label={graphLabel}
            color="text"
            size="xs"
            onClick={onOpenEntityGraph}
          />
        </EuiToolTip>
      </EuiFlexItem>
      {(onAddToChat || onAddToCase) && (
        <EuiFlexItem grow={false}>
          {/* Mounted only once opened: a mounted popover scans its button for focusables, too costly per row. */}
          {isMoreActionsOpen ? (
            <EuiPopover
              aria-label={i18nStrings.moreActions}
              button={moreActionsButton}
              isOpen
              closePopover={() => setIsMoreActionsOpen(false)}
              panelPaddingSize="none"
              anchorPosition="downLeft"
            >
              <EuiContextMenuPanel
                items={[
                  ...(onAddToChat
                    ? [
                        <EuiContextMenuItem
                          key="addToChat"
                          icon="addToChat"
                          onClick={() => {
                            setIsMoreActionsOpen(false);
                            onAddToChat();
                          }}
                        >
                          {i18nStrings.addToChat}
                        </EuiContextMenuItem>,
                      ]
                    : []),
                  ...(onAddToCase
                    ? [
                        <EuiContextMenuItem
                          key="addToCase"
                          icon="briefcase"
                          onClick={() => {
                            setIsMoreActionsOpen(false);
                            onAddToCase();
                          }}
                        >
                          {ADD_TO_CASE}
                        </EuiContextMenuItem>,
                      ]
                    : []),
                ]}
              />
            </EuiPopover>
          ) : (
            moreActionsButton
          )}
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};

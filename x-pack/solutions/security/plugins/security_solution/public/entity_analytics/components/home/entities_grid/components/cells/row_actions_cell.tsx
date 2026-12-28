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
import type { Row } from '../../common';

const i18nStrings = {
  investigateInTimeline: i18n.translate(
    'xpack.securitySolution.entityAnalytics.home.rowActions.investigateInTimelineTooltip',
    { defaultMessage: 'Investigate in timeline' }
  ),
  openEntityGraph: i18n.translate(
    'xpack.securitySolution.entityAnalytics.home.rowActions.openEntityGraphTooltip',
    { defaultMessage: 'Open entity graph' }
  ),
  moreActions: i18n.translate(
    'xpack.securitySolution.entityAnalytics.home.rowActions.moreActionsTooltip',
    { defaultMessage: 'More actions' }
  ),
  addToChat: i18n.translate(
    'xpack.securitySolution.entityAnalytics.home.rowActions.addToChatLabel',
    { defaultMessage: 'Add to chat' }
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
}

interface RowActionsCellProps {
  onInvestigateInTimeline?: () => void;
  onOpenEntityGraph: () => void;
  onAddToChat?: () => void;
  onAddToCase?: () => void;
}

export const RowActionsCell: React.FC<RowActionsCellProps> = ({
  onInvestigateInTimeline,
  onOpenEntityGraph,
  onAddToChat,
  onAddToCase,
}) => {
  const [isMoreActionsOpen, setIsMoreActionsOpen] = useState(false);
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

  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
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
        <EuiToolTip content={i18nStrings.openEntityGraph} disableScreenReaderOutput>
          <EuiButtonIcon
            data-test-subj="eaGridRowOpenEntityGraph"
            iconType="graphApp"
            aria-label={i18nStrings.openEntityGraph}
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

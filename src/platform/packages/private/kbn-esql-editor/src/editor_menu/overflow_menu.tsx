/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React, { useCallback, useState } from 'react';
import { EuiContextMenu, EuiPopover } from '@elastic/eui';
import type { EuiContextMenuPanelDescriptor } from '@elastic/eui';
import { useHelpMenuPanels, useMenuPopoverStyles } from './help_popover';
import { HELP_PANEL_ID } from './menu_constants';
import { MoreActionsButton } from './more_actions_button';
import { helpLabel, moreActionsLabel } from './menu_i18n';

const OVERFLOW_PANEL_ID = 'overflow';

export interface OverflowItem {
  name: string;
  icon?: string | React.ReactElement;
  disabled?: boolean;
  panel?: string;
  onClick?: () => void;
  'data-test-subj': string;
}

export const OverflowMenu = ({
  items,
  hideRecommendedQueries,
  onOpenDocs,
}: {
  items: OverflowItem[];
  hideRecommendedQueries?: boolean;
  onOpenDocs: () => void;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [hasEnteredHelp, setHasEnteredHelp] = useState(false);
  const closeMenu = useCallback(() => {
    setIsOpen(false);
    setHasEnteredHelp(false);
  }, []);
  const helpPanels = useHelpMenuPanels({
    isOpen: hasEnteredHelp,
    hideRecommendedQueries,
    onOpenDocs,
    closeMenu,
  });
  const popoverStyles = useMenuPopoverStyles();

  const panels: EuiContextMenuPanelDescriptor[] = [
    {
      id: OVERFLOW_PANEL_ID,
      items: items.map(({ onClick, ...item }) => ({
        ...item,
        ...(onClick && {
          onClick: () => {
            onClick();
            closeMenu();
          },
        }),
      })),
    },
    ...helpPanels.map((panel) =>
      panel.id === HELP_PANEL_ID ? { ...panel, title: helpLabel } : panel
    ),
  ];

  return (
    <EuiPopover
      aria-label={moreActionsLabel}
      isOpen={isOpen}
      closePopover={closeMenu}
      panelPaddingSize="none"
      anchorPosition="downCenter"
      panelProps={{ 'data-test-subj': 'ESQLEditor-more-actions-panel' }}
      button={<MoreActionsButton onClick={() => (isOpen ? closeMenu() : setIsOpen(true))} />}
    >
      <div css={popoverStyles}>
        <EuiContextMenu
          initialPanelId={OVERFLOW_PANEL_ID}
          panels={panels}
          onPanelChange={({ panelId }) => {
            if (panelId !== OVERFLOW_PANEL_ID) {
              setHasEnteredHelp(true);
            }
          }}
        />
      </div>
    </EuiPopover>
  );
};

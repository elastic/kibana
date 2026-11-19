/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState } from 'react';
import { EuiButtonIcon, EuiPopover, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { SecondaryNavigation, type MenuItem } from '@kbn/ui-side-navigation';

const pinLabel = i18n.translate('core.ui.chrome.secondaryNav.pinLabel', {
  defaultMessage: 'Pin the menu',
});

export interface SecondaryNavHeaderToggleProps {
  item: MenuItem;
  activeItemId?: string;
  /** Omitted when the application panel is too narrow to dock the menu. */
  onPin?: () => void;
}

/**
 * Opens the secondary menu from the app header while it is not docked in the application panel.
 * Rendered in the app's React tree, so it must not read Chrome component context.
 */
export const SecondaryNavHeaderToggle = ({
  item,
  activeItemId,
  onPin,
}: SecondaryNavHeaderToggleProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const close = () => setIsOpen(false);
  const title = item.secondaryMenuTitle ?? item.label;
  const toggleLabel = i18n.translate('core.ui.chrome.secondaryNav.toggleLabel', {
    defaultMessage: '{title} menu',
    values: { title },
  });

  return (
    <EuiPopover
      aria-label={title}
      anchorPosition="downLeft"
      button={
        <EuiToolTip content={toggleLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            aria-expanded={isOpen}
            aria-label={toggleLabel}
            color="text"
            data-test-subj="chromeSecondaryNavToggle"
            iconType="menu"
            onClick={() => setIsOpen((open) => !open)}
          />
        </EuiToolTip>
      }
      closePopover={close}
      hasArrow={false}
      isOpen={isOpen}
      panelPaddingSize="none"
    >
      <SecondaryNavigation
        variant="popover"
        item={item}
        activeItemId={activeItemId}
        onItemClick={close}
        headerAction={
          onPin && (
            <EuiToolTip content={pinLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                aria-label={pinLabel}
                color="text"
                data-test-subj="chromeSecondaryNavPin"
                iconType="pin"
                onClick={() => {
                  close();
                  onPin();
                }}
                size="xs"
              />
            </EuiToolTip>
          )
        }
      />
    </EuiPopover>
  );
};

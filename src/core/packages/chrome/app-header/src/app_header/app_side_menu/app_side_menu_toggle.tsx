/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { MouseEvent, ReactNode } from 'react';
import React, { useState } from 'react';
import { EuiButtonIcon, EuiPopover, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { AppHeaderMenuToggleButton } from '@kbn/ui-app-header';
import { SecondaryNavigationFrame } from '@kbn/ui-side-navigation';

const pinLabel = i18n.translate('core.ui.chrome.appSideMenu.pinLabel', {
  defaultMessage: 'Pin the menu',
});

const unpinLabel = i18n.translate('core.ui.chrome.appSideMenu.unpinLabel', {
  defaultMessage: 'Unpin the menu',
});

export const AppSideMenuPinButton = ({
  isPinned,
  onClick,
}: {
  isPinned: boolean;
  onClick: () => void;
}) => {
  const label = isPinned ? unpinLabel : pinLabel;
  return (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <EuiButtonIcon
        aria-label={label}
        color="text"
        data-test-subj={isPinned ? 'appSideMenuUnpin' : 'appSideMenuPin'}
        iconType={isPinned ? 'pinFill' : 'pin'}
        onClick={onClick}
        size="xs"
      />
    </EuiToolTip>
  );
};

/** Menu body, or a render function that places the pin button itself. */
export type AppSideMenuContent = ReactNode | ((pinButton: ReactNode) => ReactNode);

interface AppSideMenuFrameProps {
  variant: 'panel' | 'popover';
  title?: ReactNode;
  ariaLabel: string;
  content: AppSideMenuContent;
  pinButton?: ReactNode;
}

export const AppSideMenuFrame = ({
  variant,
  title,
  ariaLabel,
  content,
  pinButton,
}: AppSideMenuFrameProps) => {
  const placesPinButton = typeof content === 'function';
  return (
    <SecondaryNavigationFrame
      variant={variant}
      title={title}
      ariaLabel={ariaLabel}
      data-test-subj="appSideMenu"
      headerAction={placesPinButton ? undefined : pinButton}
    >
      {placesPinButton ? content(pinButton) : content}
    </SecondaryNavigationFrame>
  );
};

export interface AppSideMenuToggleProps {
  title?: ReactNode;
  ariaLabel: string;
  content: AppSideMenuContent;
  /** Omitted when there is not enough room to dock the menu. */
  onPin?: () => void;
}

/** Opens an undocked `AppSideMenu` in a popover from the start of the app header. */
export const AppSideMenuToggle = ({ title, ariaLabel, content, onPin }: AppSideMenuToggleProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const close = () => setIsOpen(false);

  // Following a link in the menu navigates away, so the popover closes.
  const handleClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest('a[href]')) {
      close();
    }
  };

  return (
    <EuiPopover
      aria-label={ariaLabel}
      anchorPosition="downLeft"
      button={
        <AppHeaderMenuToggleButton label={ariaLabel} onClick={() => setIsOpen((open) => !open)} />
      }
      closePopover={close}
      hasArrow={false}
      isOpen={isOpen}
      panelPaddingSize="none"
    >
      <div onClickCapture={handleClickCapture}>
        <AppSideMenuFrame
          variant="popover"
          title={title}
          ariaLabel={ariaLabel}
          content={content}
          pinButton={
            onPin && (
              <AppSideMenuPinButton
                isPinned={false}
                onClick={() => {
                  close();
                  onPin();
                }}
              />
            )
          }
        />
      </div>
    </EuiPopover>
  );
};

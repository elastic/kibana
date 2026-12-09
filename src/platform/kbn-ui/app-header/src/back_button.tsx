/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiPopover,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import React, { useCallback, useMemo, useState } from 'react';
import { asOptionalPlainText } from './as_plain_text';
import { APP_HEADER_TEST_SUBJECTS } from './test_subjects';

const backLabel = i18n.translate('kbnUI.appHeader.backButtonAriaLabel', {
  defaultMessage: 'Back',
});

const getBackToLabel = (destination: string) =>
  i18n.translate('kbnUI.appHeader.backButtonAriaLabelWithDestination', {
    defaultMessage: 'Back to {destination}',
    values: { destination },
  });

const backMenuLabel = i18n.translate('kbnUI.appHeader.backButtonMenuAriaLabel', {
  defaultMessage: 'Open back navigation menu',
});

const useBackButtonStyles = () => {
  const { euiTheme } = useEuiTheme();

  return useMemo(() => {
    const button = css`
      color: ${euiTheme.colors.textSubdued};
    `;

    return { button };
  }, [euiTheme]);
};

export interface BackNavigation {
  backHref: string;
  backOnClick?: React.MouseEventHandler;
  backDestinationLabel?: string;
}

export interface BackButtonProps {
  targets: BackNavigation[];
}

export const BackButton = React.memo<BackButtonProps>(({ targets }) => {
  const styles = useBackButtonStyles();
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);

  const togglePopover = useCallback(() => setIsPopoverOpen((open) => !open), []);
  const closePopover = useCallback(() => setIsPopoverOpen(false), []);

  const primary = targets[0];
  const destinationLabel = asOptionalPlainText(primary?.backDestinationLabel);
  const tooltip = destinationLabel ? getBackToLabel(destinationLabel) : backLabel;
  const buttonLabel = targets.length > 1 ? backMenuLabel : tooltip;

  if (!primary) {
    return null;
  }

  const buttonIcon = (
    <EuiButtonIcon
      iconType="sortLeft"
      color="text"
      display="empty"
      size="xs"
      css={styles.button}
      aria-label={buttonLabel}
      data-test-subj={APP_HEADER_TEST_SUBJECTS.back}
      {...(targets.length > 1
        ? {
            onClick: togglePopover,
            'aria-haspopup': 'menu' as const,
            'aria-expanded': isPopoverOpen,
          }
        : { href: primary.backHref, onClick: primary.backOnClick })}
    />
  );

  // Multi-target popover serves the breadcrumb-derived fallback. Explicit
  // registrations pass one target.
  if (targets.length > 1) {
    return (
      <EuiPopover
        aria-label={tooltip}
        button={<EuiToolTip content={tooltip}>{buttonIcon}</EuiToolTip>}
        isOpen={isPopoverOpen}
        closePopover={closePopover}
        panelPaddingSize="none"
        anchorPosition="downLeft"
      >
        <EuiContextMenuPanel
          items={targets.map((target, idx) => (
            <EuiContextMenuItem
              key={idx}
              href={target.backHref}
              onClick={(event) => {
                closePopover();
                target.backOnClick?.(event);
              }}
            >
              {asOptionalPlainText(target.backDestinationLabel) ?? target.backHref}
            </EuiContextMenuItem>
          ))}
        />
      </EuiPopover>
    );
  }

  // The button's aria-label already carries this text; skip the tooltip's
  // aria-describedby so screen readers announce the name only once.
  return (
    <EuiToolTip content={tooltip} disableScreenReaderOutput>
      {buttonIcon}
    </EuiToolTip>
  );
});

BackButton.displayName = 'BackButton';

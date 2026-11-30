/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  EuiHeaderSectionItemButton,
  EuiIcon,
  EuiNotificationBadge,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';

export interface NotificationBellButtonProps {
  isOpen: boolean;
  hasUnread: boolean;
  /** Unread count once the list has loaded. Omit while only the boolean status is known. */
  unreadCount?: number;
  controlsId: string;
  onClick: () => void;
}

const buttonAriaLabel = (hasUnread: boolean, unreadCount?: number): string => {
  if (typeof unreadCount === 'number') {
    return i18n.translate('xpack.notificationCenterComponents.bell.buttonAriaLabel', {
      defaultMessage:
        '{unreadCount, plural, =0 {Notifications} one {Notifications, # unread} other {Notifications, # unread}}',
      values: { unreadCount },
    });
  }
  return i18n.translate('xpack.notificationCenterComponents.bell.unreadButtonAriaLabel', {
    defaultMessage: '{hasUnread, select, true {Notifications, unread} other {Notifications}}',
    values: { hasUnread: String(hasUnread) },
  });
};

const useStyles = () => {
  const { euiTheme } = useEuiTheme();

  return useMemo(
    () => ({
      badge: css`
        position: absolute;
        top: 9%;
        inset-inline-end: -${euiTheme.size.xs};
        box-shadow: 0 0 0 ${euiTheme.border.width.thin} ${euiTheme.colors.emptyShade};
      `,
    }),
    [euiTheme]
  );
};

/** Header bell. The badge is hidden when nothing is unread. */
export const NotificationBellButton = ({
  isOpen,
  hasUnread,
  unreadCount,
  controlsId,
  onClick,
}: NotificationBellButtonProps) => {
  const styles = useStyles();
  const showBadge = typeof unreadCount === 'number' ? unreadCount > 0 : hasUnread;

  return (
    <EuiHeaderSectionItemButton
      aria-label={buttonAriaLabel(hasUnread, unreadCount)}
      aria-expanded={isOpen}
      aria-haspopup="dialog"
      aria-controls={controlsId}
      data-test-subj="notificationCenterBellButton"
      onClick={onClick}
    >
      <EuiIcon type="bell" size="m" aria-hidden={true} />
      {showBadge ? (
        <EuiNotificationBadge
          css={styles.badge}
          color="accent"
          aria-hidden={true}
          data-test-subj="notificationCenterUnreadBadge"
        >
          {typeof unreadCount === 'number' ? unreadCount : '\u00a0'}
        </EuiNotificationBadge>
      ) : null}
    </EuiHeaderSectionItemButton>
  );
};

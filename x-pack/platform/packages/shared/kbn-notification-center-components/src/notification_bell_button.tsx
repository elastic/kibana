/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiHeaderSectionItemButton, EuiIcon, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';

export interface NotificationBellButtonProps {
  isOpen: boolean;
  hasUnread: boolean;
  /** Unread count from the status poll, or from the list once it has loaded. */
  unreadCount?: number;
  /** True when `unreadCount` stopped at the server cap and more unread notifications exist. */
  unreadCountCapped?: boolean;
  onClick: () => void;
}

const buttonAriaLabel = (
  hasUnread: boolean,
  unreadCount?: number,
  unreadCountCapped = false
): string => {
  if (typeof unreadCount === 'number' && unreadCountCapped) {
    return i18n.translate('xpack.notificationCenterComponents.bell.cappedButtonAriaLabel', {
      defaultMessage: 'Notifications, {unreadCount} or more unread',
      values: { unreadCount },
    });
  }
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

const tooltipContent = (
  hasUnread: boolean,
  unreadCount?: number,
  unreadCountCapped = false
): string => {
  if (typeof unreadCount === 'number' && unreadCount > 0) {
    if (unreadCountCapped) {
      return i18n.translate('xpack.notificationCenterComponents.bell.cappedUnreadCountTooltip', {
        defaultMessage:
          '{unreadCount, plural, one {#+ new notification} other {#+ new notifications}}',
        values: { unreadCount },
        description:
          'Hover text on the notification bell when the unread count reached its cap. # is the cap.',
      });
    }
    return i18n.translate('xpack.notificationCenterComponents.bell.unreadCountTooltip', {
      defaultMessage: '{unreadCount, plural, one {# new notification} other {# new notifications}}',
      values: { unreadCount },
    });
  }
  if (hasUnread) {
    return i18n.translate('xpack.notificationCenterComponents.bell.unreadTooltip', {
      defaultMessage: 'New notifications',
    });
  }
  return i18n.translate('xpack.notificationCenterComponents.bell.tooltip', {
    defaultMessage: 'Notifications',
  });
};

/** Header bell. A filled circle marks unread notifications; the count is in the hover tooltip. */
export const NotificationBellButton = ({
  isOpen,
  hasUnread,
  unreadCount,
  unreadCountCapped = false,
  onClick,
}: NotificationBellButtonProps) => {
  const showDot = typeof unreadCount === 'number' ? unreadCount > 0 : hasUnread;

  return (
    <EuiToolTip
      content={isOpen ? null : tooltipContent(hasUnread, unreadCount, unreadCountCapped)}
      position="bottom"
      disableScreenReaderOutput
    >
      <EuiHeaderSectionItemButton
        aria-label={buttonAriaLabel(hasUnread, unreadCount, unreadCountCapped)}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        data-test-subj="notificationCenterBellButton"
        notification={showDot || undefined}
        notificationColor="primary"
        onClick={onClick}
      >
        <EuiIcon type="bell" size="m" aria-hidden={true} />
      </EuiHeaderSectionItemButton>
    </EuiToolTip>
  );
};

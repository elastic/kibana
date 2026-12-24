/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { EuiIcon, EuiToolTip, useEuiTheme } from '@elastic/eui';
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

const BUTTON_SIZE_PX = 32;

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

/**
 * Header bell. Same bordered 32px control and unread dot as the help button.
 * The count stays in the hover tooltip.
 */
export const NotificationBellButton = ({
  isOpen,
  hasUnread,
  unreadCount,
  unreadCountCapped = false,
  onClick,
}: NotificationBellButtonProps) => {
  const { euiTheme } = useEuiTheme();
  const showDot = typeof unreadCount === 'number' ? unreadCount > 0 : hasUnread;
  const icon = <EuiIcon type="bell" size="m" color="subdued" aria-hidden={true} />;

  return (
    <EuiToolTip
      content={isOpen ? null : tooltipContent(hasUnread, unreadCount, unreadCountCapped)}
      position="bottom"
      disableScreenReaderOutput
    >
      <button
        type="button"
        aria-label={buttonAriaLabel(hasUnread, unreadCount, unreadCountCapped)}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        data-test-subj="notificationCenterBellButton"
        onClick={onClick}
        css={css({
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxSizing: 'border-box',
          width: `${BUTTON_SIZE_PX}px`,
          height: `${BUTTON_SIZE_PX}px`,
          padding: 0,
          background: 'transparent',
          cursor: 'pointer',
          border: '1px solid var(--header-btn-border)',
          '&:hover': { background: 'var(--header-btn-hover)' },
          '&:focus-visible': {
            outline: '2px solid var(--header-btn-focus)',
            outlineOffset: -2,
          },
        })}
        style={
          {
            '--header-btn-border': euiTheme.colors.borderBasePlain,
            '--header-btn-hover': euiTheme.colors.backgroundBaseInteractiveHover,
            '--header-btn-focus': euiTheme.colors.primary,
            borderRadius: euiTheme.border.radius.control,
          } as React.CSSProperties
        }
      >
        {showDot ? (
          <span
            css={css({
              position: 'relative',
              display: 'inline-flex',
            })}
          >
            {icon}
            <EuiIcon
              type="dot"
              size="s"
              color="primary"
              aria-hidden
              data-test-subj="notificationCenterBellDot"
              css={css({
                position: 'absolute',
                top: `-${euiTheme.size.xs}`,
                right: `-${euiTheme.size.xs}`,
                pointerEvents: 'none',
                stroke: euiTheme.colors.emptyShade,
                strokeWidth: '2px',
                paintOrder: 'stroke',
              })}
            />
          </span>
        ) : (
          icon
        )}
      </button>
    </EuiToolTip>
  );
};

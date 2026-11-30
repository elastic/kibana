/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useMemo } from 'react';
import type { HttpStart } from '@kbn/core/public';
import type { NotificationListItem } from '../../common';
import { NotificationListItemView } from './notification_list_item';

export interface NotificationPopoverProps {
  http: HttpStart;
  titleId: string;
  items: NotificationListItem[];
  isLoading: boolean;
  hasError: boolean;
  isMarkingAll: boolean;
  /** All privilege. Read-only callers can open the list but cannot mark it read. */
  canUpdate: boolean;
  canMarkAllRead: boolean;
  onMarkAllRead: () => void;
  onSelect: (notification: NotificationListItem, followLink: boolean) => void;
}

const useStyles = () => {
  const { euiTheme } = useEuiTheme();

  return useMemo(
    () => ({
      panel: css`
        width: 520px;
        max-width: calc(100vw - ${euiTheme.size.xl});
      `,
      header: css`
        padding: ${euiTheme.size.m} ${euiTheme.size.m} ${euiTheme.size.s};
      `,
      status: css`
        padding: ${euiTheme.size.l} ${euiTheme.size.m};
        text-align: center;
      `,
      list: css`
        list-style: none;
        margin: 0;
        padding: 0;
        max-height: 480px;
        overflow-y: auto;

        > li:not(:last-child) {
          border-bottom: ${euiTheme.border.thin};
        }
      `,
    }),
    [euiTheme]
  );
};

const settingsLabel = i18n.translate('xpack.notificationCenter.popover.settingsButtonAriaLabel', {
  defaultMessage: 'Notification settings',
});

/** Every notification, clear-all, and the empty and error states. */
export const NotificationPopover = ({
  http,
  titleId,
  items,
  isLoading,
  hasError,
  isMarkingAll,
  canUpdate,
  canMarkAllRead,
  onMarkAllRead,
  onSelect,
}: NotificationPopoverProps) => {
  const styles = useStyles();
  const newCount = items.filter((item) => item.isRead === false).length;

  return (
    <div css={styles.panel} aria-labelledby={titleId} data-test-subj="notificationCenterPopover">
      <EuiFlexGroup
        alignItems="center"
        justifyContent="spaceBetween"
        gutterSize="s"
        responsive={false}
        css={styles.header}
      >
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h2 id={titleId}>
              {newCount > 0 ? (
                <FormattedMessage
                  id="xpack.notificationCenter.popover.newNotificationsTitle"
                  defaultMessage="{count, plural, one {# New notification} other {# New notifications}}"
                  values={{ count: newCount }}
                />
              ) : (
                <FormattedMessage
                  id="xpack.notificationCenter.popover.notificationsTitle"
                  defaultMessage="Notifications"
                />
              )}
            </h2>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="s"
                color="primary"
                disabled={isMarkingAll || !canMarkAllRead}
                data-test-subj="notificationCenterMarkAllRead"
                onClick={onMarkAllRead}
              >
                <FormattedMessage
                  id="xpack.notificationCenter.popover.clearAllButtonLabel"
                  defaultMessage="Clear all"
                />
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiToolTip content={settingsLabel} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="gear"
                  color="text"
                  size="xs"
                  aria-label={settingsLabel}
                  data-test-subj="notificationCenterSettingsButton"
                />
              </EuiToolTip>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
      {isLoading ? (
        <div css={styles.status}>
          <EuiLoadingSpinner size="m" data-test-subj="notificationCenterLoading" />
        </div>
      ) : null}
      {!isLoading && hasError ? (
        <EuiText size="s" color="danger" css={styles.status}>
          <FormattedMessage
            id="xpack.notificationCenter.popover.loadErrorMessage"
            defaultMessage="Notifications could not be loaded."
          />
        </EuiText>
      ) : null}
      {!isLoading && !hasError && items.length === 0 ? (
        <EuiText size="s" color="subdued" css={styles.status}>
          <FormattedMessage
            id="xpack.notificationCenter.popover.emptyDescription"
            defaultMessage="No notifications"
          />
        </EuiText>
      ) : null}
      {!isLoading && !hasError && items.length > 0 ? (
        <ul css={styles.list}>
          {items.map((notification) => (
            <li key={notification.notification_id}>
              <NotificationListItemView
                notification={notification}
                http={http}
                canUpdate={canUpdate}
                onSelect={onSelect}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};

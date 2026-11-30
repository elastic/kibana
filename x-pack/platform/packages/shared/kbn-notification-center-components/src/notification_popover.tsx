/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useMemo } from 'react';
import type { NotificationViewItem } from './types';
import { NotificationListItemView } from './notification_list_item';

export interface NotificationPopoverProps {
  titleId: string;
  panelId: string;
  items: NotificationViewItem[];
  isLoading: boolean;
  hasError: boolean;
  isMarkingAll: boolean;
  /** All privilege. Read-only callers can open the list but cannot mark it read. */
  canUpdate: boolean;
  onMarkAllRead: () => void;
  onMarkRead: (id: string) => void;
  onOpen: (id: string) => void;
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

const loadingLabel = i18n.translate('xpack.notificationCenterComponents.popover.loadingAriaLabel', {
  defaultMessage: 'Loading notifications',
});

/** Recent notifications, clear-all, and the empty and error states. */
export const NotificationPopover = ({
  titleId,
  panelId,
  items,
  isLoading,
  hasError,
  isMarkingAll,
  canUpdate,
  onMarkAllRead,
  onMarkRead,
  onOpen,
}: NotificationPopoverProps) => {
  const styles = useStyles();
  const unreadCount = items.filter((item) => !item.isRead).length;

  return (
    <div
      css={styles.panel}
      id={panelId}
      aria-labelledby={titleId}
      data-test-subj="notificationCenterPopover"
    >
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
              {unreadCount > 0 ? (
                <FormattedMessage
                  id="xpack.notificationCenterComponents.popover.newNotificationsTitle"
                  defaultMessage="{count, plural, one {# New notification} other {# New notifications}}"
                  values={{ count: unreadCount }}
                />
              ) : (
                <FormattedMessage
                  id="xpack.notificationCenterComponents.popover.notificationsTitle"
                  defaultMessage="Notifications"
                />
              )}
            </h2>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="s"
            color="primary"
            disabled={!canUpdate || unreadCount === 0 || isMarkingAll}
            isLoading={isMarkingAll}
            data-test-subj="notificationCenterMarkAllRead"
            onClick={onMarkAllRead}
          >
            <FormattedMessage
              id="xpack.notificationCenterComponents.popover.clearAllButtonLabel"
              defaultMessage="Clear all"
            />
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
      {isLoading ? (
        <div css={styles.status}>
          <EuiLoadingSpinner
            size="m"
            aria-label={loadingLabel}
            data-test-subj="notificationCenterLoading"
          />
        </div>
      ) : null}
      {!isLoading && hasError ? (
        <EuiText size="s" color="danger" css={styles.status} role="alert">
          <FormattedMessage
            id="xpack.notificationCenterComponents.popover.loadErrorMessage"
            defaultMessage="Notifications could not be loaded."
          />
        </EuiText>
      ) : null}
      {!isLoading && !hasError && items.length === 0 ? (
        <EuiText size="s" color="subdued" css={styles.status}>
          <FormattedMessage
            id="xpack.notificationCenterComponents.popover.emptyDescription"
            defaultMessage="No notifications"
          />
        </EuiText>
      ) : null}
      {!isLoading && !hasError && items.length > 0 ? (
        <ul css={styles.list} aria-busy={isMarkingAll}>
          {items.map((notification) => (
            <li key={notification.id}>
              <NotificationListItemView
                notification={notification}
                canUpdate={canUpdate}
                onMarkRead={onMarkRead}
                onOpen={onOpen}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};

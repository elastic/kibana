/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIllustration,
  EuiLoadingSpinner,
  EuiScreenReaderOnly,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { globalPeopleNetwork } from '@elastic/eui-illustrations';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useMemo } from 'react';
import type { NotificationViewItem } from './types';
import { NotificationListItemView } from './notification_list_item';

/** Shared by the list and the empty state so the popover stays the same height. */
const NOTIFICATION_LIST_HEIGHT = '480px';

export interface NotificationPopoverProps {
  titleId: string;
  items: NotificationViewItem[];
  isLoading: boolean;
  hasError: boolean;
  isMarkingAll: boolean;
  /** All privilege. Read-only callers can open the list but cannot mark it read. */
  canUpdate: boolean;
  onMarkAllRead: () => void;
  onMarkRead: (id: string) => void;
  onOpen: (id: string) => void;
  /** Account page, `{appUrl}/security/account`. */
  settingsHref: string;
  onOpenSettings: () => void;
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
        max-height: ${NOTIFICATION_LIST_HEIGHT};
        overflow-y: auto;

        > li:not(:last-child) {
          border-bottom: ${euiTheme.border.thin};
        }
      `,
      empty: css`
        display: flex;
        align-items: center;
        justify-content: center;
        min-height: ${NOTIFICATION_LIST_HEIGHT};
      `,
      illustration: css`
        display: block;
        inline-size: calc(${euiTheme.size.xxxxl} * 2);
        max-inline-size: 100%;
        margin-inline: auto;
      `,
    }),
    [euiTheme]
  );
};

/** Recent notifications, clear-all, and the empty and error states. */
export const NotificationPopover = ({
  titleId,
  items,
  isLoading,
  hasError,
  isMarkingAll,
  canUpdate,
  onMarkAllRead,
  onMarkRead,
  onOpen,
  settingsHref,
  onOpenSettings,
}: NotificationPopoverProps) => {
  const styles = useStyles();
  const unreadCount = items.filter((item) => !item.isRead).length;
  const loadingLabel = i18n.translate(
    'xpack.notificationCenterComponents.popover.loadingAriaLabel',
    { defaultMessage: 'Loading notifications' }
  );
  const settingsLabel = i18n.translate(
    'xpack.notificationCenterComponents.popover.settingsLinkLabel',
    { defaultMessage: 'User settings' }
  );
  const openSettings = (event: React.MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    onOpenSettings();
  };

  return (
    <div css={styles.panel} data-test-subj="notificationCenterPopover">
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
          <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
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
            <EuiFlexItem grow={false}>
              <EuiToolTip content={settingsLabel} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="gear"
                  size="s"
                  color="primary"
                  href={settingsHref}
                  aria-label={settingsLabel}
                  data-test-subj="notificationCenterSettings"
                  onClick={openSettings}
                />
              </EuiToolTip>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
      {isLoading ? (
        <div css={styles.status} role="status">
          <EuiLoadingSpinner
            size="m"
            aria-hidden={true}
            data-test-subj="notificationCenterLoading"
          />
          <EuiScreenReaderOnly>
            <p>{loadingLabel}</p>
          </EuiScreenReaderOnly>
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
        <div css={styles.empty} role="status" data-test-subj="notificationCenterEmptyState">
          <EuiEmptyPrompt
            layout="vertical"
            color="transparent"
            paddingSize="l"
            icon={
              <span css={styles.illustration}>
                <EuiIllustration type={globalPeopleNetwork} alt="" />
              </span>
            }
            title={
              <h2>
                <FormattedMessage
                  id="xpack.notificationCenterComponents.popover.emptyTitle"
                  defaultMessage="There are no notifications"
                />
              </h2>
            }
            titleSize="s"
            body={
              <p>
                <FormattedMessage
                  id="xpack.notificationCenterComponents.popover.emptyDescription"
                  defaultMessage="Keep up to date with all the important actions you, your teams and agents take. You can configure what you can get notified on."
                />
              </p>
            }
            actions={
              <EuiButton
                size="s"
                color="primary"
                href={settingsHref}
                data-test-subj="notificationCenterEmptySettings"
                onClick={openSettings}
              >
                <FormattedMessage
                  id="xpack.notificationCenterComponents.popover.emptySettingsButtonLabel"
                  defaultMessage="Go to Notification settings"
                />
              </EuiButton>
            }
          />
        </div>
      ) : null}
      {!isLoading && !hasError && items.length > 0 ? (
        <ul css={styles.list} aria-labelledby={titleId} aria-busy={isMarkingAll}>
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

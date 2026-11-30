/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiPopover,
  EuiScreenReaderOnly,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage, FormattedRelative } from '@kbn/i18n-react';
import React, { useMemo, useState } from 'react';
import type { NotificationSeverity, NotificationViewItem } from './types';
import { NotificationAvatar } from './notification_avatar';

export interface NotificationListItemProps {
  notification: NotificationViewItem;
  /** When false, mark-read actions are omitted. Opening a link still works. */
  canUpdate: boolean;
  onMarkRead: (id: string) => void;
  onOpen: (id: string) => void;
}

const severityLabel = (severity: NotificationSeverity): string => {
  switch (severity) {
    case 'warning':
      return i18n.translate('xpack.notificationCenterComponents.listItem.warningSeverityLabel', {
        defaultMessage: 'Warning',
      });
    case 'error':
      return i18n.translate('xpack.notificationCenterComponents.listItem.errorSeverityLabel', {
        defaultMessage: 'Error',
      });
    case 'critical':
      return i18n.translate('xpack.notificationCenterComponents.listItem.criticalSeverityLabel', {
        defaultMessage: 'Critical',
      });
    case 'info':
      return i18n.translate('xpack.notificationCenterComponents.listItem.infoSeverityLabel', {
        defaultMessage: 'Info',
      });
  }
};

const useStyles = (severity: NotificationSeverity) => {
  const { euiTheme } = useEuiTheme();
  const severityColor = {
    info: euiTheme.colors.primary,
    warning: euiTheme.colors.warning,
    error: euiTheme.colors.danger,
    critical: euiTheme.colors.danger,
  }[severity];
  const severityWidth =
    severity === 'critical' ? euiTheme.border.width.thick : euiTheme.border.width.thin;

  return useMemo(
    () => ({
      row: css`
        display: flex;
        align-items: flex-start;
        gap: ${euiTheme.size.s};
        padding: ${euiTheme.size.m};
        background: transparent;
        border-inline-start: ${severityWidth} solid ${severityColor};

        &:hover {
          background: ${euiTheme.colors.backgroundBaseInteractiveHover};
        }
      `,
      rowUnread: css`
        background: ${euiTheme.colors.backgroundLightPrimary};

        &:hover {
          background: ${euiTheme.colors.backgroundLightPrimary};
        }
      `,
      main: css`
        display: flex;
        align-items: flex-start;
        gap: ${euiTheme.size.m};
        flex: 1;
        min-width: 0;
        margin: 0;
        padding: 0;
        border: none;
        background: transparent;
        color: ${euiTheme.colors.textParagraph};
        font: inherit;
        font-size: ${euiTheme.size.m};
        line-height: ${euiTheme.font.lineHeightMultiplier};
        text-align: start;
        text-decoration: none;
        cursor: pointer;
      `,
      copy: css`
        min-width: 0;
      `,
      time: css`
        color: ${euiTheme.colors.textSubdued};
      `,
      actions: css`
        flex-shrink: 0;
        align-self: center;
      `,
    }),
    [euiTheme, severityColor, severityWidth]
  );
};

const isModifiedClick = (event: React.MouseEvent): boolean =>
  event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;

const actionsLabel = i18n.translate(
  'xpack.notificationCenterComponents.listItem.actionsButtonAriaLabel',
  { defaultMessage: 'Notification actions' }
);

const NotificationRowActions = ({
  notification,
  canUpdate,
  onMarkRead,
  onOpen,
}: {
  notification: NotificationViewItem;
  canUpdate: boolean;
  onMarkRead: NotificationListItemProps['onMarkRead'];
  onOpen: NotificationListItemProps['onOpen'];
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const close = () => setIsOpen(false);
  if (!canUpdate && !notification.ctaLabel) {
    return null;
  }

  return (
    <EuiPopover
      aria-label={actionsLabel}
      isOpen={isOpen}
      closePopover={close}
      panelPaddingSize="none"
      anchorPosition="downLeft"
      button={
        <EuiToolTip content={actionsLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="ellipsis"
            color="text"
            size="xs"
            aria-label={actionsLabel}
            data-test-subj="notificationCenterListItemActions"
            onClick={() => setIsOpen((open) => !open)}
          />
        </EuiToolTip>
      }
    >
      <EuiContextMenuPanel
        items={[
          ...(canUpdate
            ? [
                <EuiContextMenuItem
                  key="markRead"
                  disabled={notification.isRead}
                  data-test-subj="notificationCenterMarkRead"
                  onClick={() => {
                    close();
                    onMarkRead(notification.id);
                  }}
                >
                  <FormattedMessage
                    id="xpack.notificationCenterComponents.listItem.markReadButtonLabel"
                    defaultMessage="Mark as read"
                  />
                </EuiContextMenuItem>,
              ]
            : []),
          ...(notification.ctaLabel
            ? [
                <EuiContextMenuItem
                  key="open"
                  onClick={() => {
                    close();
                    onOpen(notification.id);
                  }}
                >
                  {notification.ctaLabel}
                </EuiContextMenuItem>,
              ]
            : []),
        ]}
      />
    </EuiPopover>
  );
};

/** One notification: severity stripe, avatar, title with relative time, and a row actions menu. */
export const NotificationListItemView = ({
  notification,
  canUpdate,
  onMarkRead,
  onOpen,
}: NotificationListItemProps) => {
  const styles = useStyles(notification.severity);
  const content = (
    <>
      <NotificationAvatar
        namespaceLabel={notification.namespaceLabel}
        namespaceIcon={notification.namespaceIcon}
        senderLabel={notification.senderLabel}
      />
      <span css={styles.copy}>
        {notification.isRead ? null : (
          <EuiScreenReaderOnly>
            <span>
              <FormattedMessage
                id="xpack.notificationCenterComponents.listItem.unreadStatusLabel"
                defaultMessage="Unread."
              />
            </span>
          </EuiScreenReaderOnly>
        )}
        <EuiScreenReaderOnly>
          <span>
            <FormattedMessage
              id="xpack.notificationCenterComponents.listItem.severityStatusLabel"
              defaultMessage="{severity}."
              values={{ severity: severityLabel(notification.severity) }}
            />
          </span>
        </EuiScreenReaderOnly>
        <FormattedMessage
          id="xpack.notificationCenterComponents.listItem.titleWithTimeLabel"
          defaultMessage="{title} • {time}"
          values={{
            title: notification.title,
            time: <FormattedRelative value={notification.timestamp} />,
          }}
        />
      </span>
    </>
  );
  const controlProps = {
    css: styles.main,
    'data-test-subj': 'notificationCenterListItem',
    'data-is-read': notification.isRead ? 'true' : 'false',
    'data-severity': notification.severity,
  };

  return (
    <div css={[styles.row, !notification.isRead && styles.rowUnread]}>
      {notification.href ? (
        <a
          {...controlProps}
          href={notification.href}
          onClick={(event) => {
            if (!isModifiedClick(event)) {
              event.preventDefault();
              onOpen(notification.id);
            }
          }}
        >
          {content}
        </a>
      ) : (
        <button
          {...controlProps}
          type="button"
          onClick={() =>
            notification.ctaLabel ? onOpen(notification.id) : onMarkRead(notification.id)
          }
        >
          {content}
        </button>
      )}
      <span css={styles.actions}>
        <NotificationRowActions
          notification={notification}
          canUpdate={canUpdate}
          onMarkRead={onMarkRead}
          onOpen={onOpen}
        />
      </span>
    </div>
  );
};

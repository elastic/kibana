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
  useEuiFontSize,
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

const severityStatusLabel = (severity: NotificationSeverity): string => {
  switch (severity) {
    case 'warning':
      return i18n.translate(
        'xpack.notificationCenterComponents.listItem.warningSeverityStatusLabel',
        { defaultMessage: 'Warning.' }
      );
    case 'error':
      return i18n.translate(
        'xpack.notificationCenterComponents.listItem.errorSeverityStatusLabel',
        { defaultMessage: 'Error.' }
      );
    case 'critical':
      return i18n.translate(
        'xpack.notificationCenterComponents.listItem.criticalSeverityStatusLabel',
        { defaultMessage: 'Critical.' }
      );
    case 'info':
      return i18n.translate('xpack.notificationCenterComponents.listItem.infoSeverityStatusLabel', {
        defaultMessage: 'Info.',
      });
  }
};

const useStyles = () => {
  const { euiTheme } = useEuiTheme();
  const bodyFont = useEuiFontSize(euiTheme.font.body.scale);

  return useMemo(
    () => ({
      row: css`
        display: flex;
        align-items: center;
        gap: ${euiTheme.size.s};
        padding: ${euiTheme.size.m};
        background: transparent;

        &:hover {
          background: ${euiTheme.colors.backgroundBaseInteractiveHover};
        }
      `,
      main: css`
        display: flex;
        align-items: center;
        gap: ${euiTheme.size.m};
        flex: 1;
        min-width: 0;
        margin: 0;
        padding: 0;
        border: none;
        background: transparent;
        font-family: ${euiTheme.font.family};
        font-weight: ${euiTheme.font.weight[euiTheme.font.body.weight]};
        font-size: ${bodyFont.fontSize};
        line-height: ${bodyFont.lineHeight};
        text-align: start;
        cursor: pointer;

        &&,
        &&:hover,
        &&:focus,
        &&:visited {
          color: ${euiTheme.colors.textParagraph};
          text-decoration: none;
        }

        &:focus {
          outline: none;
        }

        &:focus-visible {
          outline: ${euiTheme.focus.width} solid ${euiTheme.focus.color};
          outline-offset: -${euiTheme.focus.width};
        }
      `,
      copy: css`
        min-width: 0;
      `,
      sender: css`
        font-weight: ${euiTheme.font.weight.bold};
      `,
      unreadTitle: css`
        font-weight: ${euiTheme.font.weight.semiBold};
      `,
      time: css`
        color: ${euiTheme.colors.textSubdued};
      `,
      actions: css`
        flex-shrink: 0;
        align-self: center;
      `,
    }),
    [bodyFont.fontSize, bodyFont.lineHeight, euiTheme]
  );
};

const isModifiedClick = (event: React.MouseEvent): boolean =>
  event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;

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
  const actionsLabel = i18n.translate(
    'xpack.notificationCenterComponents.listItem.actionsButtonAriaLabel',
    {
      defaultMessage: 'Actions for {title}',
      values: { title: notification.title },
    }
  );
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
            aria-expanded={isOpen}
            aria-haspopup="dialog"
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
                    defaultMessage="Clear"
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

/** One notification: avatar, title with relative time, and a row actions menu. */
export const NotificationListItemView = ({
  notification,
  canUpdate,
  onMarkRead,
  onOpen,
}: NotificationListItemProps) => {
  const styles = useStyles();
  const hasSegments = Boolean(notification.titleSegments?.length);
  const title = (
    // Rich titles keep unstyled runs at regular weight so the producer's bold runs stand out;
    // the unread highlight background still marks the row.
    <span css={notification.isRead || hasSegments ? undefined : styles.unreadTitle}>
      {hasSegments
        ? notification.titleSegments?.map((segment, index) =>
            segment.style === 'bold' ? (
              <strong key={index} css={styles.sender}>
                {segment.text}
              </strong>
            ) : (
              <React.Fragment key={index}>{segment.text}</React.Fragment>
            )
          )
        : notification.title}
    </span>
  );
  const time = (
    <span css={styles.time}>
      <FormattedRelative value={notification.timestamp} />
    </span>
  );
  const content = (
    <>
      <NotificationAvatar
        namespaceLabel={notification.namespaceLabel}
        namespaceIcon={notification.namespaceIcon}
        senderLabel={notification.senderLabel}
        senderAvatar={notification.senderAvatar}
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
          <span>{severityStatusLabel(notification.severity)}</span>
        </EuiScreenReaderOnly>
        {notification.senderLabel ? (
          <FormattedMessage
            id="xpack.notificationCenterComponents.listItem.senderTitleWithTimeLabel"
            defaultMessage="{sender} {title} • {time}"
            description="Bold sender name, then the notification title, then when it arrived."
            values={{
              sender: <strong css={styles.sender}>{notification.senderLabel}</strong>,
              title,
              time,
            }}
          />
        ) : (
          <FormattedMessage
            id="xpack.notificationCenterComponents.listItem.titleWithTimeLabel"
            defaultMessage="{title} • {time}"
            description="Notification title, then when it arrived. Keep the separator between them."
            values={{ title, time }}
          />
        )}
        {!notification.href && !notification.ctaLabel && !notification.isRead ? (
          <EuiScreenReaderOnly>
            <span>
              <FormattedMessage
                id="xpack.notificationCenterComponents.listItem.markReadRowActionLabel"
                defaultMessage="Clear."
              />
            </span>
          </EuiScreenReaderOnly>
        ) : null}
        {!notification.href && notification.ctaLabel ? (
          <EuiScreenReaderOnly>
            <span>{notification.ctaLabel}</span>
          </EuiScreenReaderOnly>
        ) : null}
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
    <div css={styles.row}>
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

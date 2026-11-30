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
import type { HttpStart } from '@kbn/core/public';
import type { NotificationListItem } from '../../common';
import { NotificationAvatar } from './notification_avatar';

export interface NotificationListItemProps {
  notification: NotificationListItem;
  http: HttpStart;
  /** When false, mark-read actions are omitted. Opening a link still works. */
  canUpdate: boolean;
  onSelect: (notification: NotificationListItem, followLink: boolean) => void;
}

const useStyles = () => {
  const { euiTheme } = useEuiTheme();

  return useMemo(
    () => ({
      row: css`
        display: flex;
        align-items: flex-start;
        gap: ${euiTheme.size.s};
        padding: ${euiTheme.size.m};
        background: transparent;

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
    [euiTheme]
  );
};

const isModifiedClick = (event: React.MouseEvent): boolean =>
  event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;

const actionsLabel = i18n.translate('xpack.notificationCenter.listItem.actionsButtonAriaLabel', {
  defaultMessage: 'Notification actions',
});

const NotificationRowActions = ({
  notification,
  canUpdate,
  onSelect,
}: {
  notification: NotificationListItem;
  canUpdate: boolean;
  onSelect: NotificationListItemProps['onSelect'];
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const close = () => setIsOpen(false);
  const isUnread = notification.isRead === false;
  const linkText = notification.cta?.linkText;
  if (!canUpdate && !linkText) {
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
                  disabled={!isUnread}
                  data-test-subj="notificationCenterMarkRead"
                  onClick={() => {
                    close();
                    onSelect(notification, false);
                  }}
                >
                  <FormattedMessage
                    id="xpack.notificationCenter.listItem.markReadButtonLabel"
                    defaultMessage="Mark as read"
                  />
                </EuiContextMenuItem>,
              ]
            : []),
          ...(linkText
            ? [
                <EuiContextMenuItem
                  key="open"
                  onClick={() => {
                    close();
                    onSelect(notification, true);
                  }}
                >
                  {linkText}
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
  http,
  canUpdate,
  onSelect,
}: NotificationListItemProps) => {
  const styles = useStyles();
  const isUnread = notification.isRead === false;
  const href = notification.cta ? http.basePath.prepend(notification.cta.link) : undefined;
  const content = (
    <>
      <NotificationAvatar notification={notification} />
      <span css={styles.copy}>
        {isUnread ? (
          <EuiScreenReaderOnly>
            <span>
              <FormattedMessage
                id="xpack.notificationCenter.listItem.unreadStatus"
                defaultMessage="Unread"
              />
            </span>
          </EuiScreenReaderOnly>
        ) : null}
        {notification.title}
        <span css={styles.time}>
          {' • '}
          <FormattedRelative value={notification['@timestamp']} />
        </span>
      </span>
    </>
  );
  const controlProps = {
    css: styles.main,
    'data-test-subj': 'notificationCenterListItem',
    'data-is-read': isUnread ? 'false' : 'true',
  };

  return (
    <div css={[styles.row, isUnread && styles.rowUnread]}>
      {href ? (
        <a
          {...controlProps}
          href={href}
          onClick={(event) => {
            const followLink = !isModifiedClick(event);
            if (followLink) {
              event.preventDefault();
            }
            onSelect(notification, followLink);
          }}
        >
          {content}
        </a>
      ) : (
        <button {...controlProps} type="button" onClick={() => onSelect(notification, false)}>
          {content}
        </button>
      )}
      <span css={styles.actions}>
        <NotificationRowActions
          notification={notification}
          canUpdate={canUpdate}
          onSelect={onSelect}
        />
      </span>
    </div>
  );
};

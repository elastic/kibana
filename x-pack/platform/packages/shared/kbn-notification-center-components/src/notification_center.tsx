/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPopover, useGeneratedHtmlId } from '@elastic/eui';
import React from 'react';
import type { NotificationViewItem } from './types';
import { NotificationBellButton } from './notification_bell_button';
import { NotificationPopover } from './notification_popover';

export interface NotificationCenterProps {
  items: NotificationViewItem[];
  isOpen: boolean;
  isLoading: boolean;
  hasError: boolean;
  isMarkingAll: boolean;
  canUpdate: boolean;
  hasUnread: boolean;
  /** From the unread-status poll, then replaced by the loaded list. */
  unreadCount?: number;
  /** True when `unreadCount` is the server cap and more unread notifications exist. */
  unreadCountCapped?: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onOpen: (id: string) => void;
  /** Account page, `{appUrl}/security/account`. */
  settingsHref: string;
  onOpenSettings: () => void;
}

/** Bell, unread dot, and the popover that lists recent notifications. */
export const NotificationCenter = ({
  items,
  isOpen,
  isLoading,
  hasError,
  isMarkingAll,
  canUpdate,
  hasUnread,
  unreadCount,
  unreadCountCapped = false,
  onOpenChange,
  onMarkRead,
  onMarkAllRead,
  onOpen,
  settingsHref,
  onOpenSettings,
}: NotificationCenterProps) => {
  const titleId = useGeneratedHtmlId({ prefix: 'notificationCenterTitle' });

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => onOpenChange(false)}
      ownFocus
      anchorPosition="downRight"
      panelPaddingSize="none"
      aria-labelledby={titleId}
      button={
        <NotificationBellButton
          isOpen={isOpen}
          hasUnread={hasUnread}
          unreadCount={unreadCount}
          unreadCountCapped={unreadCountCapped}
          onClick={() => onOpenChange(!isOpen)}
        />
      }
    >
      <NotificationPopover
        titleId={titleId}
        items={items}
        isLoading={isLoading}
        hasError={hasError}
        isMarkingAll={isMarkingAll}
        canUpdate={canUpdate}
        onMarkAllRead={onMarkAllRead}
        onMarkRead={onMarkRead}
        onOpen={onOpen}
        settingsHref={settingsHref}
        onOpenSettings={onOpenSettings}
      />
    </EuiPopover>
  );
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiHeaderSectionItemButton, EuiIcon, EuiPopover, useGeneratedHtmlId } from '@elastic/eui';
import type { ApplicationStart, HttpStart, ToastsStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import React, { useCallback, useEffect, useState } from 'react';
import type { NotificationListItem } from '../../common';
import {
  fetchNotifications,
  fetchUnreadStatus,
  markAllNotificationsRead,
  markNotificationRead,
} from '../api';
import { NotificationPopover } from './notification_popover';

const UNREAD_POLL_INTERVAL_MS = 30_000;

export interface NotificationCenterBellProps {
  http: HttpStart;
  application: ApplicationStart;
  toasts: ToastsStart;
}

const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error('Notification request failed');

const isUnread = (notification: NotificationListItem): boolean => notification.isRead === false;

/** Global header bell. A dot means the user has unread notifications. */
export const NotificationCenterBell = ({
  http,
  application,
  toasts,
}: NotificationCenterBellProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const [hasUnread, setHasUnread] = useState(false);
  const [items, setItems] = useState<NotificationListItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [isMarkingAll, setIsMarkingAll] = useState(false);

  const refreshUnread = useCallback(async () => {
    try {
      const status = await fetchUnreadStatus(http);
      setHasUnread(status.hasUnread);
    } catch {
      // Keep the last dot. The next poll retries.
    }
  }, [http]);

  useEffect(() => {
    void refreshUnread();
    const timer = window.setInterval(() => {
      void refreshUnread();
    }, UNREAD_POLL_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshUnread();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshUnread]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    setHasError(false);
    fetchNotifications(http)
      .then((result) => {
        if (!cancelled) {
          setItems(result.items);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHasError(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [http, isOpen]);

  const feature = application.capabilities.notificationCenter;
  const canUpdate = typeof feature === 'object' && feature !== null && feature.update === true;

  const onSelect = useCallback(
    async (notification: NotificationListItem, followLink: boolean) => {
      if (canUpdate) {
        try {
          await markNotificationRead(http, notification.notification_id);
          setItems((current) =>
            current.map((item) =>
              item.notification_id === notification.notification_id
                ? { ...item, isRead: true }
                : item
            )
          );
        } catch (error) {
          toasts.addError(toError(error), {
            title: i18n.translate('xpack.notificationCenter.popover.markReadErrorMessage', {
              defaultMessage: 'Notification could not be marked as read.',
            }),
          });
        }
      }

      const link = notification.cta?.link;
      if (followLink && link) {
        setIsOpen(false);
      }
      void refreshUnread();
      if (followLink && link) {
        await application.navigateToUrl(http.basePath.prepend(link));
      }
    },
    [application, canUpdate, http, refreshUnread, toasts]
  );

  const onMarkAllRead = useCallback(async () => {
    if (!canUpdate) {
      return;
    }
    setIsMarkingAll(true);
    try {
      await markAllNotificationsRead(http);
      setItems((current) => current.map((item) => ({ ...item, isRead: true })));
      setHasUnread(false);
    } catch (error) {
      toasts.addError(toError(error), {
        title: i18n.translate('xpack.notificationCenter.popover.markAllReadErrorMessage', {
          defaultMessage: 'Notifications could not be marked as read.',
        }),
      });
    } finally {
      setIsMarkingAll(false);
      void refreshUnread();
    }
  }, [canUpdate, http, refreshUnread, toasts]);

  const ariaLabel = i18n.translate('xpack.notificationCenter.bell.buttonAriaLabel', {
    defaultMessage: '{hasUnread, select, true {Notifications, unread} other {Notifications}}',
    values: { hasUnread: String(hasUnread) },
  });
  const titleId = useGeneratedHtmlId({ prefix: 'notificationCenterTitle' });

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downRight"
      panelPaddingSize="none"
      aria-labelledby={titleId}
      button={
        <EuiHeaderSectionItemButton
          aria-label={ariaLabel}
          aria-expanded={isOpen}
          aria-haspopup="dialog"
          notification={hasUnread}
          data-test-subj="notificationCenterBellButton"
          onClick={() => setIsOpen((open) => !open)}
        >
          <EuiIcon type="bell" size="m" aria-hidden={true} />
        </EuiHeaderSectionItemButton>
      }
    >
      <NotificationPopover
        http={http}
        titleId={titleId}
        items={items}
        isLoading={isLoading}
        hasError={hasError}
        isMarkingAll={isMarkingAll}
        canUpdate={canUpdate}
        canMarkAllRead={canUpdate && items.some(isUnread)}
        onMarkAllRead={() => {
          void onMarkAllRead();
        }}
        onSelect={(notification, followLink) => {
          void onSelect(notification, followLink);
        }}
      />
    </EuiPopover>
  );
};

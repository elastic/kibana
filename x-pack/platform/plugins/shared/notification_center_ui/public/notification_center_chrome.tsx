/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationStart, CoreStart, HttpStart, ToastsStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import type { NotificationSenderAvatar, NotificationViewItem } from '@kbn/notification-center-components';
import { NotificationCenter } from '@kbn/notification-center-components';
import type { NotificationListItem } from '@kbn/notification-center-plugin/common';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import React, { useCallback, useEffect, useState } from 'react';
import { fetchNotifications, fetchUnreadStatus } from './api';
import { getNamespacePresentation } from './namespace_presentation';
import { getCtaHref, navigateToCta } from './open_cta';
import {
  markAllNotificationsRead,
  markNotificationRead,
  markNotificationsSeen,
} from './read_state_client';

const UNREAD_POLL_INTERVAL_MS = 30_000;

type Locators = SharePluginStart['url']['locators'];

export interface NotificationCenterChromeProps {
  http: HttpStart;
  application: ApplicationStart;
  toasts: ToastsStart;
  userStorage: CoreStart['userStorage'];
  locators: Locators;
  /** Resolves sender profile avatars. Without it rows fall back to initials. */
  userProfile?: Pick<CoreStart['userProfile'], 'bulkGet'>;
}

const toError = (error: unknown): Error =>
  error instanceof Error
    ? error
    : new Error(
        i18n.translate('xpack.notificationCenterUi.chrome.requestFailedErrorMessage', {
          defaultMessage: 'Notification request failed.',
        })
      );

/** Profile uids start with `u_`; component senders such as `inference.lifecycle` never do. */
const isProfileUid = (id: string | undefined): id is string => id?.startsWith('u_') === true;

interface AvatarData {
  avatar?: { imageUrl?: string | null; initials?: string; color?: string };
}

const toViewItem = (
  notification: NotificationListItem,
  href: string | undefined,
  avatars: Record<string, NotificationSenderAvatar | undefined>
): NotificationViewItem => {
  const { prettyName, icon } = getNamespacePresentation(notification.namespace);
  return {
    id: notification.notification_id,
    title: notification.title,
    titleSegments: notification.title_segments,
    timestamp: notification['@timestamp'],
    severity: notification.severity,
    isRead: notification.isRead !== false,
    namespaceLabel: prettyName,
    namespaceIcon: icon,
    senderLabel: notification.sender?.name ?? notification.sender?.id,
    senderAvatar: notification.sender ? avatars[notification.sender.id] : undefined,
    ctaLabel: notification.cta?.linkText,
    href,
  };
};

/** Header bell. Clearing a notification (click, "Clear", "Clear all") writes `core.userStorage` and removes it from the list. A call-to-action resolves through its locator. */
export const NotificationCenterChrome = ({
  http,
  application,
  toasts,
  userStorage,
  locators,
  userProfile,
}: NotificationCenterChromeProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const [hasUnread, setHasUnread] = useState(false);
  const [polledUnreadCount, setPolledUnreadCount] = useState<number | undefined>(undefined);
  const [polledUnreadCapped, setPolledUnreadCapped] = useState(false);
  const [items, setItems] = useState<NotificationListItem[]>([]);
  const [hrefs, setHrefs] = useState<Record<string, string | undefined>>({});
  const [avatars, setAvatars] = useState<Record<string, NotificationSenderAvatar | undefined>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [isMarkingAll, setIsMarkingAll] = useState(false);

  const refreshUnread = useCallback(async () => {
    try {
      const status = await fetchUnreadStatus(http);
      setHasUnread(status.hasUnread);
      setPolledUnreadCount(status.unreadCount);
      setPolledUnreadCapped(status.capped);
    } catch {
      // Keep the last badge. The next poll retries.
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

  const feature = application.capabilities.notificationCenter;
  // Read state lives in the caller's own user storage, so Read-only users may clear their own
  // notifications. The `update` capability is deliberately not required.
  const canUpdate =
    typeof feature === 'object' &&
    feature !== null &&
    feature.show === true &&
    userStorage.isAvailable();

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    setHasError(false);
    fetchNotifications(http)
      .then(async (result) => {
        const nextHrefs: Record<string, string | undefined> = {};
        await Promise.all(
          result.items.map(async (notification) => {
            nextHrefs[notification.notification_id] = await getCtaHref(
              notification.cta,
              locators,
              (path) => http.basePath.prepend(path)
            );
          })
        );
        const nextAvatars: Record<string, NotificationSenderAvatar | undefined> = {};
        const uids = [
          ...new Set(result.items.map((item) => item.sender?.id).filter(isProfileUid)),
        ];
        if (userProfile && uids.length > 0) {
          try {
            const profiles = await userProfile.bulkGet<AvatarData>({ uids, dataPath: 'avatar' });
            for (const profile of profiles) {
              const avatar = profile.data?.avatar;
              nextAvatars[profile.uid] = {
                ...(avatar?.imageUrl && { imageUrl: avatar.imageUrl }),
                ...(avatar?.initials && { initials: avatar.initials }),
                ...(avatar?.color && { color: avatar.color }),
              };
            }
          } catch {
            // Initials from the sender name stand in when profiles cannot be resolved.
          }
        }
        if (!cancelled) {
          setItems(result.items);
          setHrefs(nextHrefs);
          setAvatars(nextAvatars);
          // Opening the bell clears the dot, but the items stay unread until clicked or cleared.
          const newest = result.items.reduce<string | undefined>(
            (latest, item) =>
              !latest || Date.parse(item['@timestamp']) > Date.parse(latest)
                ? item['@timestamp']
                : latest,
            undefined
          );
          setHasUnread(false);
          if (newest && canUpdate) {
            markNotificationsSeen(userStorage, newest)
              .catch(() => {
                // The dot may reappear on the next poll. Nothing else depends on this marker.
              })
              .finally(() => {
                void refreshUnread();
              });
          }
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
  }, [http, isOpen, locators, userProfile, canUpdate, refreshUnread, userStorage]);

  const markRead = useCallback(
    async (id: string) => {
      if (!canUpdate) {
        return;
      }
      try {
        await markNotificationRead(userStorage, id);
        // Cleared notifications leave the list. They stay in the index.
        setItems((current) => current.filter((item) => item.notification_id !== id));
      } catch (error) {
        toasts.addError(toError(error), {
          title: i18n.translate('xpack.notificationCenterUi.chrome.markReadErrorMessage', {
            defaultMessage: 'Notification could not be marked as read.',
          }),
        });
      }
      void refreshUnread();
    },
    [canUpdate, refreshUnread, toasts, userStorage]
  );

  const onOpen = useCallback(
    async (id: string) => {
      const notification = items.find((item) => item.notification_id === id);
      if (canUpdate && notification?.isRead === false) {
        await markRead(id);
      }
      setIsOpen(false);
      const followed = await navigateToCta(notification?.cta, locators, application, (path) =>
        http.basePath.prepend(path)
      );
      if (notification?.cta && !followed) {
        toasts.addError(
          new Error(
            i18n.translate('xpack.notificationCenterUi.chrome.locatorErrorDescription', {
              defaultMessage: 'The notification link is unavailable.',
            })
          ),
          {
            title: i18n.translate('xpack.notificationCenterUi.chrome.locatorErrorMessage', {
              defaultMessage: 'Notification link could not be opened.',
            }),
          }
        );
      }
    },
    [application, canUpdate, http.basePath, items, locators, markRead, toasts]
  );

  const onMarkAllRead = useCallback(async () => {
    if (!canUpdate) {
      return;
    }
    setIsMarkingAll(true);
    try {
      await markAllNotificationsRead(userStorage);
      setItems([]);
      setHasUnread(false);
      setPolledUnreadCount(0);
      setPolledUnreadCapped(false);
    } catch (error) {
      toasts.addError(toError(error), {
        title: i18n.translate('xpack.notificationCenterUi.chrome.markAllReadErrorMessage', {
          defaultMessage: 'Notifications could not be marked as read.',
        }),
      });
    } finally {
      setIsMarkingAll(false);
      void refreshUnread();
    }
  }, [canUpdate, refreshUnread, toasts, userStorage]);

  const settingsHref = http.basePath.prepend('/security/account');
  const onOpenSettings = useCallback(() => {
    setIsOpen(false);
    void application.navigateToUrl(settingsHref);
  }, [application, settingsHref]);

  const viewItems = items.map((notification) =>
    toViewItem(notification, hrefs[notification.notification_id], avatars)
  );
  // The dot follows the polled status, which counts only what arrived after the bell was last
  // opened. The list's unread items stay unread after opening, so they must not drive the dot.
  const unreadCount = polledUnreadCount;
  const unreadCountCapped = polledUnreadCapped;

  const onOpenChange = useCallback((nextOpen: boolean) => {
    if (nextOpen) {
      // Clear the dot on click, without waiting for the list or the seen marker to be written.
      setHasUnread(false);
      setPolledUnreadCount(0);
      setPolledUnreadCapped(false);
    }
    setIsOpen(nextOpen);
  }, []);

  return (
    <NotificationCenter
      items={viewItems}
      isOpen={isOpen}
      isLoading={isLoading}
      hasError={hasError}
      isMarkingAll={isMarkingAll}
      canUpdate={canUpdate}
      hasUnread={hasUnread}
      unreadCount={unreadCount}
      unreadCountCapped={unreadCountCapped}
      onOpenChange={onOpenChange}
      onMarkRead={(id) => {
        void markRead(id);
      }}
      onMarkAllRead={() => {
        void onMarkAllRead();
      }}
      onOpen={(id) => {
        void onOpen(id);
      }}
      settingsHref={settingsHref}
      onOpenSettings={onOpenSettings}
    />
  );
};

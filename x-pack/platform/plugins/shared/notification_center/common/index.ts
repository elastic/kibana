/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const PLUGIN_ID = 'notificationCenter' as const;
export const PLUGIN_NAME = 'Notification Center' as const;

export {
  NOTIFICATION_CENTER_UI_ENABLED_FLAG,
  NOTIFICATION_CENTER_UI_ENABLED_DEFAULT,
  NOTIFICATION_CENTER_ROLLOUT_SEGMENT_FLAG,
  NOTIFICATION_CENTER_ROLLOUT_SEGMENT_DEFAULT,
  NOTIFICATION_TYPE_FLAGS,
  NOTIFICATION_TYPE_ENABLED_DEFAULT,
  NOTIFICATION_CHANNEL_EMAIL_FLAG,
  NOTIFICATION_CHANNEL_EMAIL_DEFAULT,
} from './feature_flags';

export {
  READ_ALL_BEFORE_KEY,
  READ_ALL_BEFORE_DEFAULT,
  SEEN_BEFORE_KEY,
  OVERRIDES_KEY,
  MAX_OVERRIDES,
  overridesSchema,
  withMarkedRead,
} from './read_state_storage';
export type { ReadOverride, ReadOverrides } from './read_state_storage';

export {
  DISABLED_NAMESPACES_KEY,
  MAX_DISABLED_NAMESPACES,
  disabledNamespacesSchema,
} from './notification_preferences';
export type { DisabledNamespaces } from './notification_preferences';

export {
  notificationIdSchema,
  notificationWriteSchema,
  notificationReadSchema,
  notificationSenderSchema,
  ctaSchema,
  notificationChannelSchema,
  emailChannelSchema,
  SEVERITY,
  SEVERITIES,
} from './notification_schema';

export { NOTIFICATION_CENTER_FEATURE_ID, uiPrivileges } from './features';

export {
  NOTIFICATION_CENTER_API_BASE,
  GET_NOTIFICATIONS_PATH,
  GET_UNREAD_STATUS_PATH,
  MARK_READ_PATH,
  MARK_ALL_READ_PATH,
} from './routes';

export { NOTIFICATION_REGISTRY } from './notification_registry';
export {
  NOTIFICATION_NAMESPACES,
  NOTIFICATION_TYPES,
  isRegisteredNotificationRef,
} from './notification_registry_utils';
export type {
  NotificationNamespace,
  NotificationTypeName,
  NotificationTypeRef,
} from './notification_registry_utils';
export type {
  NotificationDisplayMetadata,
  NotificationNamespaceDefinition,
  NotificationTypeDefinition,
  NotificationKind,
  NotificationNamespaceIcon,
} from './notification_registry_types';

export { richTitle, richTitleFromParts, bold, TITLE_SEGMENT_STYLES } from './rich_title';
export type { TitleSegment, TitleSegmentStyle, TitlePart } from './rich_title';

export type {
  Notification,
  NotificationListItem,
  NotificationInput,
  NotificationDocument,
  NotificationContent,
  NotificationSender,
  NotificationSubmitInput,
  NotificationQueryParams,
  NotificationQueryResult,
  NotificationUnreadStatus,
  StateSubmitIdParts,
  TimeseriesSubmitIdParts,
  Severity,
  Cta,
  NotificationChannel,
  EmailChannel,
} from './types';

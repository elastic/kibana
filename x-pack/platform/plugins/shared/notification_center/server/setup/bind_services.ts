/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContainerModuleLoadOptions } from 'inversify';
import { Logger, OnSetup, OnStart, PluginSetup, PluginStart } from '@kbn/core-di';
import type { Logger as ILogger } from '@kbn/core/server';
import { CoreSetup, CoreStart, Request } from '@kbn/core-di-server';
import type { FeaturesPluginSetup, FeaturesPluginStart } from '@kbn/features-plugin/server';
import { NOTIFICATION_REGISTRY } from '../../common/notification_registry';
import { NotificationCleanupService } from '../cleanup_task/cleanup_expired_notifications';
import { registerFeatures, findUnregisteredRegistryPrivileges } from '../features';
import { NotificationQueryService } from '../lib/query_notifications';
import { NotificationSubmitService } from '../lib/submit';
import { UnreadStatusService } from '../lib/query_unread_status';
import { ReadStateService } from '../lib/read_state';
import { SpaceAvailabilityService } from '../lib/space_availability';
import { registerNotificationUserStorage } from '../storage/user_storage';
import { registerNotificationCenterUiSettings } from '../ui_settings';
import { ScopedUserStorage } from '../tokens';

export const bindServices = ({ bind }: ContainerModuleLoadOptions): void => {
  bind(ScopedUserStorage)
    .toResolvedValue(
      (userStorage, request) => userStorage.asScoped(request),
      [CoreStart('userStorage'), Request]
    )
    .inRequestScope();
  bind(ReadStateService).toSelf().inRequestScope();
  bind(SpaceAvailabilityService).toSelf().inRequestScope();

  bind(NotificationQueryService).toSelf().inSingletonScope();
  bind(UnreadStatusService).toSelf().inSingletonScope();
  bind(NotificationSubmitService).toSelf().inSingletonScope();
  bind(NotificationCleanupService).toSelf().inSingletonScope();

  bind(OnSetup)
    .toResolvedValue(
      (userStorage) => () => registerNotificationUserStorage(userStorage),
      [CoreSetup('userStorage')]
    )
    .inSingletonScope();

  bind(OnSetup)
    .toResolvedValue(
      (uiSettings) => () => registerNotificationCenterUiSettings(uiSettings),
      [CoreSetup('uiSettings')]
    )
    .inSingletonScope();

  bind(OnSetup)
    .toResolvedValue(
      (features: FeaturesPluginSetup) => () => registerFeatures(features),
      [PluginSetup<FeaturesPluginSetup>('features')]
    )
    .inSingletonScope();

  // Registry types gate on literal API privilege names. A name no feature registers denies that
  // type to every user, so say so loudly. It only logs: a feature can be legitimately absent in a
  // deployment, and a missing feature must not take Kibana down.
  bind(OnStart)
    .toResolvedValue(
      (features: FeaturesPluginStart, logger: ILogger) => () => {
        const missing = findUnregisteredRegistryPrivileges(
          NOTIFICATION_REGISTRY,
          features.getKibanaFeatures()
        );
        if (missing.length > 0) {
          logger.warn(
            `Notification registry gates on API privileges no feature registers, so those types are hidden from everyone: ${missing.join(', ')}`
          );
        }
      },
      [PluginStart<FeaturesPluginStart>('features'), Logger]
    )
    .inSingletonScope();
};

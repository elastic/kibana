/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContainerModuleLoadOptions } from 'inversify';
import { OnSetup, PluginSetup } from '@kbn/core-di';
import { CoreSetup, CoreStart, Request } from '@kbn/core-di-server';
import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';
import { NotificationCleanupService } from '../cleanup_task/cleanup_expired_notifications';
import { registerFeatures } from '../features';
import { NotificationQueryService } from '../lib/query_notifications';
import { EmailChannelService } from '../lib/email_channel';
import { NotificationSubmitService } from '../lib/submit';
import { UnreadStatusService } from '../lib/query_unread_status';
import { ReadStateService } from '../lib/read_state';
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

  bind(NotificationQueryService).toSelf().inSingletonScope();
  bind(UnreadStatusService).toSelf().inSingletonScope();
  bind(EmailChannelService).toSelf().inSingletonScope();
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
};

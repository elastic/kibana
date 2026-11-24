/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart, Plugin } from '@kbn/core/public';
import type { Subscription } from 'rxjs';
import React from 'react';
import {
  NOTIFICATION_CENTER_UI_ENABLED_DEFAULT,
  NOTIFICATION_CENTER_UI_ENABLED_FLAG,
} from '../common';
import { NotificationCenterBell } from './components/notification_center_bell';
import type { NotificationCenterPublicSetup, NotificationCenterPublicStart } from './types';

const canShowNotificationCenter = (core: CoreStart): boolean => {
  const feature = core.application.capabilities.notificationCenter;
  return typeof feature === 'object' && feature !== null && feature.show === true;
};

export class NotificationCenterPlugin
  implements Plugin<NotificationCenterPublicSetup, NotificationCenterPublicStart>
{
  private uiFlagSubscription?: Subscription;
  private clearBell?: () => void;

  public setup(_core: CoreSetup): NotificationCenterPublicSetup {
    return {};
  }

  public start(core: CoreStart): NotificationCenterPublicStart {
    let shown = false;
    this.clearBell = () => {
      shown = false;
      core.chrome.controls.notifications.set(undefined);
    };
    this.uiFlagSubscription = core.featureFlags
      .getBooleanValue$(NOTIFICATION_CENTER_UI_ENABLED_FLAG, NOTIFICATION_CENTER_UI_ENABLED_DEFAULT)
      .subscribe((enabled) => {
        const canShow = enabled && canShowNotificationCenter(core);
        if (canShow === shown) {
          return;
        }
        shown = canShow;
        core.chrome.controls.notifications.set(
          canShow ? (
            <NotificationCenterBell
              http={core.http}
              application={core.application}
              toasts={core.notifications.toasts}
            />
          ) : undefined
        );
      });

    return {};
  }

  public stop() {
    this.uiFlagSubscription?.unsubscribe();
    this.uiFlagSubscription = undefined;
    this.clearBell?.();
    this.clearBell = undefined;
  }
}

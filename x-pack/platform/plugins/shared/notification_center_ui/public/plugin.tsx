/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart, Plugin } from "@kbn/core/public";
import {
  NOTIFICATION_CENTER_ROLLOUT_SEGMENT_DEFAULT,
  NOTIFICATION_CENTER_ROLLOUT_SEGMENT_FLAG,
  NOTIFICATION_CENTER_UI_ENABLED_DEFAULT,
  NOTIFICATION_CENTER_UI_ENABLED_FLAG,
} from "@kbn/notification-center-plugin/common";
import { NOTIFICATION_CENTER_ENABLED_SETTING_ID } from "@kbn/management-settings-ids";
import React from "react";
import { combineLatest, type Subscription } from "rxjs";
import { NotificationCenterChrome } from "./notification_center_chrome";
import { NotificationSettings } from "./notification_settings";
import type {
  NotificationCenterUiSetup,
  NotificationCenterUiStart,
  SetupDeps,
  StartDeps,
} from "./types";
import {
  canShowNotificationCenter,
  shouldMountNotificationCenter,
} from "./visibility";

export class NotificationCenterUiPlugin
  implements
    Plugin<
      NotificationCenterUiSetup,
      NotificationCenterUiStart,
      SetupDeps,
      StartDeps
    >
{
  private subscription?: Subscription;
  private mounted = false;
  private clearBell?: () => void;

  public setup(
    _core: CoreSetup,
    { security }: SetupDeps
  ): NotificationCenterUiSetup {
    security?.accountManagement.registerSection({
      id: "notification-settings",
      order: 100,
      render: () => <NotificationSettings />,
    });
    return {};
  }

  public start(
    core: CoreStart,
    { share }: StartDeps
  ): NotificationCenterUiStart {
    this.clearBell = () => {
      this.mounted = false;
      core.chrome.controls.notifications.set(undefined);
    };

    this.subscription = combineLatest([
      core.featureFlags.getBooleanValue$(
        NOTIFICATION_CENTER_UI_ENABLED_FLAG,
        NOTIFICATION_CENTER_UI_ENABLED_DEFAULT
      ),
      core.featureFlags.getStringValue$(
        NOTIFICATION_CENTER_ROLLOUT_SEGMENT_FLAG,
        NOTIFICATION_CENTER_ROLLOUT_SEGMENT_DEFAULT
      ),
      core.chrome.getChromeStyle$(),
      core.chrome.getActiveSolutionNavId$(),
      core.settings.client.get$<boolean>(
        NOTIFICATION_CENTER_ENABLED_SETTING_ID,
        true
      ),
    ]).subscribe(
      ([
        flagEnabled,
        rolloutSegment,
        chromeStyle,
        activeSolutionId,
        settingEnabled,
      ]) => {
        const visible = shouldMountNotificationCenter({
          // The advanced setting only takes effect while the feature flag is on.
          uiEnabled: flagEnabled && settingEnabled,
          rolloutSegment,
          chromeStyle,
          activeSolutionId,
          canShow: canShowNotificationCenter(core.application.capabilities),
        });
        if (visible === this.mounted) {
          return;
        }
        this.mounted = visible;
        core.chrome.controls.notifications.set(
          visible ? (
            <NotificationCenterChrome
              http={core.http}
              application={core.application}
              toasts={core.notifications.toasts}
              userStorage={core.userStorage}
              locators={share.url.locators}
              userProfile={core.userProfile}
            />
          ) : undefined
        );
      }
    );

    return {};
  }

  public stop() {
    this.subscription?.unsubscribe();
    this.subscription = undefined;
    if (this.mounted) {
      this.clearBell?.();
    }
    this.clearBell = undefined;
  }
}

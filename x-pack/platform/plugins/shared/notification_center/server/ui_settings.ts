/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from "@kbn/config-schema";
import type { UiSettingsServiceSetup } from "@kbn/core-ui-settings-server";
import { i18n } from "@kbn/i18n";
import { NOTIFICATION_CENTER_ENABLED_SETTING_ID } from "@kbn/management-settings-ids";

/**
 * Advanced setting that turns Kibana notifications on. The bell only mounts
 * when this is on and the `notificationCenter.uiEnabled` feature flag is on. A server setup
 * cannot read a feature flag, so the flag gates the behaviour, not the setting's registration.
 */
export const registerNotificationCenterUiSettings = (
  uiSettings: UiSettingsServiceSetup
): void => {
  uiSettings.register({
    [NOTIFICATION_CENTER_ENABLED_SETTING_ID]: {
      name: i18n.translate("xpack.notificationCenter.uiSettings.enabled.name", {
        defaultMessage: "Notifications center",
      }),
      description: i18n.translate(
        "xpack.notificationCenter.uiSettings.enabled.description",
        {
          defaultMessage:
            "Show the notifications bell in the header and deliver Kibana notifications.",
        }
      ),
      category: ['notifications'],
      schema: schema.boolean(),
      value: true,
      requiresPageReload: false,
      readonly: false,
    },
  });
};

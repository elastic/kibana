/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { CoreSetup, CoreStart, Logger } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import { OBSERVABILITY_NIGHTSHIFT_SET_UP } from '@kbn/management-settings-ids';

/**
 * Registers the per-space record of whether Nightshift is set up. Pages read it with the page
 * load, so they can tell without a request (nightshift-program#2578). Hidden from Advanced
 * Settings: only the server writes it.
 */
export const registerNightshiftSetUpSetting = (uiSettings: CoreSetup['uiSettings']): void => {
  uiSettings.register({
    [OBSERVABILITY_NIGHTSHIFT_SET_UP]: {
      category: ['observability'],
      name: i18n.translate('xpack.nightshiftInvestigations.setUpSettingName', {
        defaultMessage: 'Elastic nightshift set up',
      }),
      description: i18n.translate('xpack.nightshiftInvestigations.setUpSettingDescription', {
        defaultMessage:
          'Whether Elastic nightshift is set up in this space. Kibana keeps it up to date when nightshift is set up or removed.',
      }),
      value: false,
      type: 'boolean',
      schema: schema.boolean(),
      requiresPageReload: false,
      solutionViews: ['classic', 'oblt'],
      technicalPreview: true,
      readonly: true,
      readonlyMode: 'ui',
    },
  });
};

/**
 * Brings the space's setting in line with what the status read found. Written with the internal
 * client: the user who sets Nightshift up need not be allowed to change advanced settings.
 * Writes only on a change, and a failure is only logged: the setting is a hint for the UI, and
 * the next status read retries.
 */
export const recordNightshiftSetUp = async ({
  core,
  spaceId,
  isSetUp,
  logger,
}: {
  core: CoreStart;
  spaceId: string;
  isSetUp: boolean;
  logger: Logger;
}): Promise<void> => {
  try {
    const uiSettingsClient = core.uiSettings.asScopedToClient(
      core.savedObjects.getUnsafeInternalClient().asScopedToNamespace(spaceId)
    );
    if ((await uiSettingsClient.get<boolean>(OBSERVABILITY_NIGHTSHIFT_SET_UP)) === isSetUp) return;
    await uiSettingsClient.set(OBSERVABILITY_NIGHTSHIFT_SET_UP, isSetUp);
  } catch (error) {
    logger.warn(
      `Could not record that nightshift is ${
        isSetUp ? '' : 'not '
      }set up in space [${spaceId}]: ${error}`
    );
  }
};

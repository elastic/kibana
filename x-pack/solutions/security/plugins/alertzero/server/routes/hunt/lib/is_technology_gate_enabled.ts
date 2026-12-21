/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IUiSettingsClient, Logger } from '@kbn/core/server';
import { ALERTZERO_HUNT_TECHNOLOGY_GATE_SETTING_ID } from '@kbn/alertzero-common';

/** Reads the per-space technology check switch; a setting that cannot be read counts as off. */
export const isTechnologyGateEnabled = async (
  uiSettingsClient: IUiSettingsClient,
  logger: Logger
): Promise<boolean> => {
  try {
    return (
      (await uiSettingsClient.get<boolean>(ALERTZERO_HUNT_TECHNOLOGY_GATE_SETTING_ID)) === true
    );
  } catch (err) {
    logger.warn(`could not read the technology check setting: ${(err as Error).message}`);
    return false;
  }
};

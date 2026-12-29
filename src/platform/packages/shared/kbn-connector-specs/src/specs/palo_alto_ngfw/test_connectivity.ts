/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { getEntry, getPanosConfig, objectXpath } from './client';
import { DEFAULT_VSYS } from './constants';

/**
 * Checks that the device group (Panorama) or virtual system (firewall) of the connection exists. Reads
 * only its name: the whole entry can be larger than the response limit of the actions client.
 */
export const runTestConnectivity = async (ctx: ActionContext) => {
  const config = getPanosConfig(ctx);
  const scope =
    config.connectionMode === 'panorama'
      ? `device group ${config.deviceGroup ?? ''}`
      : `virtual system ${config.vsys || DEFAULT_VSYS}`;
  const entry = await getEntry(ctx, 'test', `${objectXpath(ctx, 'test')}/@name`);
  if (!entry) {
    throw new Error(
      `Connected, but the ${scope} does not exist on this ${config.connectionMode}. Check the connector settings.`
    );
  }
  return {
    message: `Connected to the PAN-OS ${config.connectionMode}: ${scope} found.`,
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import { SecurityException } from '../errors';

export const assertSloLicense = async (licensing: LicensingPluginStart): Promise<void> => {
  const license = await licensing.getLicense();

  if (!license.hasAtLeast('platinum')) {
    throw new SecurityException(
      'Platinum license or higher is needed to make use of this feature.'
    );
  }
};

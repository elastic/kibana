/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { assertSloLicense } from '../../client/assert_slo_license';
import type { SLORoutesDependencies } from './types';

export const assertPlatinumLicense = async (plugins: SLORoutesDependencies['plugins']) => {
  await assertSloLicense(await plugins.licensing.start());
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutServerConfig } from '../../../../../types';
import { dataFederationConfig } from '../../data_federation/stateful/base.config';
import { DATA_SOURCE_TEST_CONNECTION_FEATURE_FLAG } from '../../data_federation/shared';

export const servers: ScoutServerConfig = {
  ...dataFederationConfig,
  esTestCluster: {
    ...dataFederationConfig.esTestCluster,
    esJavaOpts: `-D${DATA_SOURCE_TEST_CONNECTION_FEATURE_FLAG}=false`,
  },
};

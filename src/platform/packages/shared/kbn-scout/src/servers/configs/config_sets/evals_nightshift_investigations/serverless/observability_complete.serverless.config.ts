/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutServerConfig } from '../../../../../types';
import { servers as tracing } from '../../evals_tracing/serverless/observability_complete.serverless.config';
import { withNightshiftInvestigations } from '../shared';

const investigations = withNightshiftInvestigations(tracing);

export const servers: ScoutServerConfig = {
  ...investigations,
  esServerlessOptions: {
    ...investigations.esServerlessOptions,
    uiam: true,
    // Since elastic/uiam#3015, UIAM rejects a longer-lived ephemeral token after 5 minutes with
    // 0xBF708D, which isTokenExpiredError doesn't renew, so investigations over 5 minutes fail.
    // Remove once Kibana renews on 0xBF708D (#308959).
    uiamEphemeralTokenExpiration: 'PT5M',
  },
};

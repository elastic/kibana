/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ELASTIC_SERVERLESS_SUPERUSER,
  ELASTIC_SERVERLESS_SUPERUSER_PASSWORD,
  LINKED_CLUSTER_PORT_OFFSET,
} from '@kbn/es';
import type { ScoutServerConfig } from '../../../../../types';
import { servers as uiamConfig } from '../../uiam_local/serverless/security_complete.serverless.config';
import { withoutSecurityTestEndpoints } from './utils';

export const servers: ScoutServerConfig = {
  ...uiamConfig,
  servers: {
    ...uiamConfig.servers,
    linkedElasticsearch: {
      ...uiamConfig.servers.elasticsearch,
      port: (uiamConfig.servers.elasticsearch.port as number) + LINKED_CLUSTER_PORT_OFFSET,
      username: ELASTIC_SERVERLESS_SUPERUSER,
      password: ELASTIC_SERVERLESS_SUPERUSER_PASSWORD,
    },
  },
  esServerlessOptions: {
    uiam: true,
    cps: true,
  },
  esTestCluster: {
    ...uiamConfig.esTestCluster,
    serverArgs: [
      ...uiamConfig.esTestCluster.serverArgs,
      // Feature flags to enable CPS compatibility for anomaly detection jobs and transforms.
      'es.transform_cross_project_feature_flag_enabled=true',
      'es.ml_cross_project_feature_flag_enabled=true',
      'es.esql_datafeeds_feature_flag_enabled=true',
    ],
  },
  kbnTestServer: {
    ...uiamConfig.kbnTestServer,
    serverArgs: [
      ...withoutSecurityTestEndpoints(uiamConfig.kbnTestServer.serverArgs),
      '--cps.cpsEnabled=true',
      '--xpack.alerting.rules.apiKeyType=uiam',
      // UIAM API keys for task-manager: required for background tasks to be eligible
      // for CPS fan-out (stock ES API keys don't carry x-client-authentication).
      '--xpack.task_manager.api_key_type=uiam',
      '--xpack.task_manager.grant_uiam_api_keys=true',
      // AlertZero Hunt routes (index scope, coverage, hunts) need these; all default off on
      // Serverless and alertzero answers 503 without them.
      '--xpack.alertzero.enabled=true',
      '--xpack.agenticInvestigations.enabled=true',
      '--xpack.proposals.enabled=true',
      '--xpack.security.serviceAccounts.enabled=true',
    ],
  },
};

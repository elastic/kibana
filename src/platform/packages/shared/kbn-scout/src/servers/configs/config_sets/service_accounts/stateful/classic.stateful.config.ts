/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { resolve } from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import type { ScoutServerConfig } from '../../../../../types';
import { servers as defaultConfig } from '../../default/stateful/classic.stateful.config';
import { securityAuditServerArgs } from '../../security_audit/shared';
import { serviceAccountsServerArgs } from '../shared';

/**
 * Stateful only. Serverless runs the UIAM backend, and Elasticsearch's user-managed service
 * accounts are deliberately unavailable there.
 */
export const servers: ScoutServerConfig = {
  ...defaultConfig,
  esTestCluster: {
    ...defaultConfig.esTestCluster,
    serverArgs: [
      ...defaultConfig.esTestCluster.serverArgs,
      'xpack.security.authc.token.timeout=15s',
    ],
  },
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: [
      ...defaultConfig.kbnTestServer.serverArgs,
      ...serviceAccountsServerArgs,
      // Workflow pages run as a service account, so their API tests live in this config set.
      '--workflowsManagement.pages.enabled=true',
      // The audit log is shared by every spec in this config set, so audit specs match events by
      // the unique account or workload they create.
      ...securityAuditServerArgs,
      // Lets the stale binding cleanup consider a binding as soon as it exists, so its spec does
      // not wait out the default day. Other specs leave bindings stale on purpose, so after its
      // first run at startup the task only runs when the cleanup spec asks. That spec waits for
      // each run it asks for to finish.
      '--xpack.security.serviceAccounts.bindingCleanup.gracePeriod=0s',
      '--xpack.security.serviceAccounts.bindingCleanup.interval=24h',
      `--plugin-path=${resolve(REPO_ROOT, 'examples/developer_examples')}`,
      `--plugin-path=${resolve(REPO_ROOT, 'examples/workflows_extensions_example')}`,
      `--plugin-path=${resolve(
        REPO_ROOT,
        'x-pack/platform/test_plugins/response_ops/task_manager/service_accounts'
      )}`,
      // Buffers server EBT events so specs can read what an execution reported.
      `--plugin-path=${resolve(
        REPO_ROOT,
        'src/platform/test_plugins/analytics/analytics_ftr_helpers'
      )}`,
    ],
  },
};

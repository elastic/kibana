/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import type { FtrConfigProviderContext } from '@kbn/test';
import { findTestPluginPaths } from '@kbn/test';
import { ScoutTestRunConfigCategory } from '@kbn/scout-info';
import { services } from './services';

export default async function ({ readConfigFile }: FtrConfigProviderContext) {
  const integrationConfig = await readConfigFile(require.resolve('../api_integration/config'));

  return {
    testConfigCategory: ScoutTestRunConfigCategory.API_TEST,
    testFiles: [
      require.resolve('./test_suites/platform'),
      require.resolve('./test_suites/task_manager'),
      require.resolve('./test_suites/event_log'),
      require.resolve('./test_suites/licensed_feature_usage'),
    ],
    services,
    servers: integrationConfig.get('servers'),
    esTestCluster: integrationConfig.get('esTestCluster'),
    apps: integrationConfig.get('apps'),
    screenshots: integrationConfig.get('screenshots'),
    junit: {
      reportName: 'Plugin Functional Tests',
    },
    kbnTestServer: {
      ...integrationConfig.get('kbnTestServer'),
      serverArgs: [
        ...integrationConfig.get('kbnTestServer.serverArgs'),
        '--xpack.eventLog.logEntries=false',
        '--xpack.eventLog.indexEntries=true',
        // Pin cases analyticsV2 ON so the `check_registered_task_types` guard is
        // deterministic regardless of the plugin's default. With v2 enabled the
        // `cases.analyticsV2.fullReset` / `cases.analyticsV2.reconciliation`
        // task types are registered and appear in the guard's expected list; if
        // the flag were left to the (toggleable) default the assertion would
        // flip-flop with it.
        '--xpack.cases.analyticsV2.enabled=true',
        '--xpack.notificationCenter.enabled=true',
        '--xpack.task_manager.monitored_aggregated_stats_refresh_rate=5000',
        '--xpack.task_manager.invalidate_api_key_task.removalDelay="1s"',
        // Pin the Cases templates flag ON so the `cases_templates_v2_migration`
        // task type is registered, matching the `check_registered_task_types` guard
        // list regardless of the plugin default.
        '--xpack.cases.templates.enabled=true',
        '--xpack.securitySolution.enableExperimental=["rulesAiSearchEnabled"]',
        `--xpack.stack_connectors.enableExperimental=${JSON.stringify([
          'crowdstrikeConnectorOn',
          'microsoftDefenderEndpointOn',
        ])}`,
        ...findTestPluginPaths([
          path.resolve(__dirname, 'plugins'),
          path.resolve(__dirname, '../../test_plugins/plugin_api_integration'),
          path.resolve(__dirname, '../../test_plugins/response_ops/plugin_api_integration'),
        ]),
        ...findTestPluginPaths(
          path.resolve(__dirname, '../../test_plugins/plugin_api_integration/plugins')
        ),
      ],
    },
  };
}

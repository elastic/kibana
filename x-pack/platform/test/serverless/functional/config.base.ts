/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { dockerRegistryPort, type FtrConfigProviderContext } from '@kbn/test';
import { ScoutTestRunConfigCategory } from '@kbn/scout-info';
import { resolve } from 'path';
import { pageObjects } from './page_objects';
import { services } from './services';
import type { CreateTestConfigOptions } from '../shared/types';
import { withUiamCertOfProject } from '../shared/uiam_cert';

export function createTestConfig<
  TServices extends {} = typeof services,
  TPageObjects extends {} = typeof pageObjects,
>(options: CreateTestConfigOptions<TServices, TPageObjects>) {
  return async ({ readConfigFile }: FtrConfigProviderContext) => {
    const svlSharedConfig = await readConfigFile(require.resolve('../shared/config.base.ts'));

    const enableFleetDockerRegistry = options.enableFleetDockerRegistry ?? true;
    const dockerServers = svlSharedConfig.get('dockerServers');

    return {
      ...svlSharedConfig.getAll(),
      dockerServers:
        !enableFleetDockerRegistry && dockerServers?.registry
          ? { ...dockerServers, registry: { ...dockerServers.registry, enabled: false } }
          : dockerServers,
      testConfigCategory: ScoutTestRunConfigCategory.UI_TEST,
      pageObjects: { ...pageObjects, ...options.pageObjects },
      services: { ...services, ...options.services },
      esTestCluster: {
        ...svlSharedConfig.get('esTestCluster'),
        serverArgs: [
          ...svlSharedConfig.get('esTestCluster.serverArgs'),
          'xpack.security.authc.native_roles.enabled=true',
          ...(options.esServerArgs ?? []),
        ],
      },
      kbnTestServer: {
        ...svlSharedConfig.get('kbnTestServer'),
        serverArgs: [
          ...withUiamCertOfProject(
            svlSharedConfig.get('kbnTestServer.serverArgs'),
            options.serverlessProject
          ),
          `--serverless=${options.serverlessProject}`,
          // Fail fast if CI can't reach Fleet's product versions API (default 60s, retried once).
          '--xpack.fleet.productVersionsApiTimeoutMs=5000',
          ...(options.kbnServerArgs ?? []),
          ...(enableFleetDockerRegistry && dockerRegistryPort
            ? [
                `--xpack.fleet.registryUrl=http://localhost:${dockerRegistryPort}`,
                `--xpack.fleet.packageVerification.mode=warn`,
              ]
            : []),
        ],
      },
      testFiles: options.testFiles,
      uiSettings: {
        defaults: {
          'accessibility:disableAnimations': true,
          'dateFormat:tz': 'UTC',
        },
        globalDefaults: {
          // Disable tours globally for all tests
          hideAnnouncements: true,
        },
      },
      // the apps section defines the urls that
      // `PageObjects.common.navigateTo(appKey)` will use.
      // Merge urls for your plugin with the urls defined in
      // Kibana's config in order to use this helper
      apps: {
        home: {
          pathname: '/app/home',
          hash: '/',
        },
        landingPage: {
          pathname: '/',
        },
        observability: {
          pathname: '/app/observability',
        },
        observabilityLogsExplorer: {
          pathname: '/app/observability-logs-explorer',
        },
        observabilityOnboarding: {
          pathname: '/app/observabilityOnboarding',
        },
        management: {
          pathname: '/app/management',
        },
        indexManagement: {
          pathname: '/app/management/data/index_management',
        },
        ingestPipelines: {
          pathname: '/app/management/ingest/ingest_pipelines',
        },
        transform: {
          pathname: '/app/management/data/transform',
        },
        connectors: {
          pathname: '/app/management/insightsAndAlerting/triggersActionsConnectors/',
        },
        triggersActions: {
          pathname: '/app/management/insightsAndAlerting/triggersActions',
        },
        settings: {
          pathname: '/app/management/kibana/settings',
        },
        login: {
          pathname: '/login',
        },
        reportingManagement: {
          pathname: '/app/management/insightsAndAlerting/reporting',
        },
        securitySolution: {
          pathname: '/app/security',
        },
        dashboard: {
          pathname: '/app/dashboards',
        },
        discover: {
          pathname: '/app/discover',
        },
        context: {
          pathname: '/app/discover',
          hash: '/context',
        },
        searchProfiler: {
          pathname: '/app/dev_tools',
          hash: '/searchprofiler',
        },
        maintenanceWindows: {
          pathname: '/app/management/insightsAndAlerting/maintenanceWindows',
        },
        fleet: {
          pathname: '/app/fleet',
        },
        integrations: {
          pathname: '/app/integrations',
        },
        ...(options.apps ?? {}),
      },
      // choose where screenshots should be saved
      screenshots: {
        directory: resolve(__dirname, 'screenshots'),
      },
      failureDebugging: {
        htmlDirectory: resolve(__dirname, 'failure_debug', 'html'),
      },
      junit: options.junit,
      suiteTags: options.suiteTags,
    };
  };
}

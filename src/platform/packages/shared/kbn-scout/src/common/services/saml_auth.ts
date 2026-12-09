/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import path from 'path';
import { URL } from 'url';
import { test } from '@playwright/test';
import {
  SERVERLESS_ROLES_ROOT_PATH,
  STATEFUL_ROLES_ROOT_PATH,
  readRolesDescriptorsFromResource,
} from '@kbn/es';
import { REPO_ROOT } from '@kbn/repo-info';
import type { HostOptions } from '@kbn/test-saml-auth';
import { SamlSessionManager } from '@kbn/test-saml-auth';
import type { ScoutTestConfig } from '../../types';
import type { Protocol } from '../../playwright/types';
import type { ScoutLogger } from './logger';

const CLOUD_LOGIN_RETRY_BUDGET_MS = 120_000;

interface LoginTimeoutState {
  baseTimeout: number;
  spentMs: number;
  activeLogins: number;
  isHook: boolean;
}

const loginTimeoutStates = new WeakMap<ReturnType<typeof test.info>, LoginTimeoutState>();

export const beginCloudLogin = (): (() => void) => {
  let testInfo;
  try {
    testInfo = test.info();
  } catch {
    return () => {};
  }
  if (!testInfo) return () => {};
  if (testInfo.timeout === 0) return () => {};

  const startedAt = Date.now();
  const timeoutBefore = testInfo.timeout;
  const previousState = loginTimeoutStates.get(testInfo);
  const extendedTimeout =
    (previousState?.baseTimeout ?? timeoutBefore) +
    (previousState?.spentMs ?? 0) +
    ((previousState?.activeLogins ?? 0) + 1) * CLOUD_LOGIN_RETRY_BUDGET_MS;
  testInfo.setTimeout(extendedTimeout);

  // In beforeAll/afterAll, timeout reads the test's default slot even though setTimeout changes
  // the hook's slot. In a test, it reads the slot we just changed.
  const isHook = testInfo.timeout !== extendedTimeout;
  let state: LoginTimeoutState;
  if (previousState && previousState.isHook === isHook) {
    state = previousState;
    state.activeLogins++;
  } else {
    state = { baseTimeout: timeoutBefore, spentMs: 0, activeLogins: 1, isHook };
    loginTimeoutStates.set(testInfo, state);
    if (previousState) testInfo.setTimeout(timeoutBefore + CLOUD_LOGIN_RETRY_BUDGET_MS);
  }

  return () => {
    const elapsedMs = Math.min(Date.now() - startedAt, CLOUD_LOGIN_RETRY_BUDGET_MS);
    state.spentMs += elapsedMs;
    state.activeLogins--;
    testInfo.setTimeout(
      state.baseTimeout + state.spentMs + state.activeLogins * CLOUD_LOGIN_RETRY_BUDGET_MS
    );
  };
};

// TODO: Add support for serverless projects with different tiers
// ref https://github.com/elastic/kibana/pull/229919
const getResourceDirPath = (config: ScoutTestConfig) => {
  return config.serverless
    ? path.resolve(SERVERLESS_ROLES_ROOT_PATH, config.projectType!)
    : path.resolve(REPO_ROOT, STATEFUL_ROLES_ROOT_PATH);
};

const createKibanaHostOptions = (config: ScoutTestConfig): HostOptions => {
  const kibanaUrl = new URL(config.hosts.kibana);
  kibanaUrl.username = config.auth.username;
  kibanaUrl.password = config.auth.password;

  return {
    protocol: kibanaUrl.protocol.replace(':', '') as Protocol,
    hostname: kibanaUrl.hostname,
    port: Number(kibanaUrl.port),
    username: kibanaUrl.username,
    password: kibanaUrl.password,
  };
};

export const createSamlSessionManager = (
  config: ScoutTestConfig,
  log: ScoutLogger,
  customRoleName?: string
) => {
  const resourceDirPath = getResourceDirPath(config);
  const rolesDefinitionPath = path.resolve(resourceDirPath, 'roles.yml');

  const supportedRoleDescriptors = readRolesDescriptorsFromResource(rolesDefinitionPath) as Record<
    string,
    unknown
  >;

  const supportedRoles = [...Object.keys(supportedRoleDescriptors)].concat(customRoleName || []);

  const sessionManager = new SamlSessionManager({
    hostOptions: createKibanaHostOptions(config),
    log,
    isCloud: config.isCloud,
    cloudLoginRetryBudgetMs: config.isCloud ? CLOUD_LOGIN_RETRY_BUDGET_MS : undefined,
    onCloudLoginStart: config.isCloud ? beginCloudLogin : undefined,
    cloudHostName: config.cloudHostName,
    supportedRoles: {
      roles: supportedRoles,
      sourcePath: rolesDefinitionPath,
    },
    cloudUsersFilePath: config.cloudUsersFilePath,
    customSamlRealm:
      config.customSamlProviderName && customRoleName
        ? { providerName: config.customSamlProviderName, roles: [customRoleName] }
        : undefined,
    serverless: config.projectType
      ? {
          uiam: config.uiam,
          projectType: config.projectType,
          organizationId: config.organizationId!,
        }
      : undefined,
  });

  log.serviceLoaded('samlAuth');

  return sessionManager;
};

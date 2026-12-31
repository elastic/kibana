/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient, ReqOptions } from '@kbn/kbn-client';
import { SamlSessionManager } from '@kbn/test-saml-auth';
import type { ToolingLog } from '@kbn/tooling-log';
import type { CloudProjectsClient, ProjectCredentials } from './cloud_projects';
import { ENV, optionalEnv, requireEnv } from './config';
import type { RunManifest } from './manifest';

export type AuthHeaders = Readonly<Record<string, string>>;

/** The part of `KbnClient` the setup steps use, so they can run with any authentication. */
export type KibanaRequester = Pick<KbnClient, 'request'>;

/** Elasticsearch and Kibana are authenticated separately: a Kibana session means nothing to ES. */
export interface TargetAuth {
  es: AuthHeaders;
  kibana: AuthHeaders;
}

/** The mock IdP organization the dev server configures UIAM with. */
const LOCAL_UIAM_ORGANIZATION_ID = 'org1234567890';
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

export const isLocalUrl = (url: string): boolean => LOCAL_HOSTS.has(new URL(url).hostname);

export const basicAuthHeaders = ({ username, password }: ProjectCredentials): AuthHeaders => ({
  Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
});

export const withAuth = (kbn: KbnClient, headers: AuthHeaders): KibanaRequester => ({
  request: <T>(options: ReqOptions) =>
    kbn.request<T>({ ...options, headers: { ...headers, ...options.headers } }),
});

/** Logs in through the mock IdP as `admin`, the way Scout does against a local serverless stack. */
const createLocalAdminSession = async (
  kibanaUrl: string,
  log: ToolingLog
): Promise<AuthHeaders> => {
  const { protocol, hostname, port } = new URL(kibanaUrl);
  const sessionManager = new SamlSessionManager({
    hostOptions: {
      protocol: protocol === 'https:' ? 'https' : 'http',
      hostname,
      port: port ? Number(port) : undefined,
      username: '',
      password: '',
    },
    isCloud: false,
    cloudUsersFilePath: '',
    serverless: { uiam: true, projectType: 'security', organizationId: LOCAL_UIAM_ORGANIZATION_ID },
    log,
  });
  return sessionManager.getApiCredentialsForRole('admin');
};

/**
 * An API key from `ALERTZERO_PERF_TARGET_API_KEY` serves both. Otherwise ES takes basic auth, and
 * so does Kibana unless the target is local: serverless UIAM refuses basic auth for creating the
 * Worker service accounts, and a local stack has the mock IdP to log in through instead.
 */
export const resolveTargetAuth = async ({
  project,
  getCloud,
  log,
}: {
  project: RunManifest['project'];
  getCloud: () => CloudProjectsClient;
  log: ToolingLog;
}): Promise<TargetAuth> => {
  const apiKey = optionalEnv(ENV.targetApiKey);
  if (apiKey) {
    const headers = { Authorization: `ApiKey ${apiKey}` };
    return { es: headers, kibana: headers };
  }
  if (project.kind === 'cloud') {
    log.warning(
      `Resetting the internal credentials of project ${project.id}, which ends any other session or run using them. Set ${ENV.targetApiKey} to avoid this.`
    );
  }
  const credentials =
    project.kind === 'cloud'
      ? await getCloud().resetCredentials(project.id)
      : { username: requireEnv(ENV.targetUsername), password: requireEnv(ENV.targetPassword) };
  const es = basicAuthHeaders(credentials);
  const kibana = isLocalUrl(project.kibanaUrl)
    ? await createLocalAdminSession(project.kibanaUrl, log)
    : es;
  return { es, kibana };
};

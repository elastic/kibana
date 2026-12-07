/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import type { KbnClient } from '@kbn/test';
import { CONNECTOR_ID as SENTINELONE_CONNECTOR_ID } from '@kbn/connector-schemas/sentinelone/constants';
import pRetry from 'p-retry';

import type { RuleResponse } from '@kbn/security-solution-detection-common';
import { EndpointError } from '@kbn/security-solution-endpoint-common';
import { fetchActiveSpace } from '../common/spaces';
import { dump } from '../common/utils';
import { createToolingLogger } from '../../../common/endpoint/data_loaders/utils';
import type {
  S1SitesListApiResponse,
  S1AgentPackage,
  S1AgentPackageListApiResponse,
} from './types';

import type { HostVm } from '../common/types';
import { createConnector, fetchConnectorByType } from '../common/connectors_services';
import { createRule, findRules } from '../common/detection_rules_services';

interface S1ClientOptions {
  /** The base URL for SentinelOne */
  url: string;
  /** The API token that should be used to communicate with SentinelOne */
  apiToken: string;
  log?: ToolingLog;
}

export class S1Client {
  protected readonly API_SITES_PATH = '/web/api/v2.1/sites';
  protected readonly API_AGENT_PACKAGES_PATH = '/web/api/v2.1/update/agent/packages';

  protected readonly log: ToolingLog;
  protected readonly setup: Promise<{
    siteToken: string;
    siteId: string;
  }>;

  constructor(private readonly options: S1ClientOptions) {
    this.log = options.log ?? createToolingLogger();

    this.setup = this.request<S1SitesListApiResponse>({
      url: this.API_SITES_PATH,
      params: {
        isDefault: true,
      },
    }).then((response) => {
      this.log.verbose(response);

      const site = response.data.sites[0];

      if (!site) {
        throw new Error(
          `Unable to retrieve SentinelOne Site information. No default sites returned`
        );
      }

      return {
        siteToken: site.registrationToken,
        siteId: site.id,
      };
    });
  }

  protected async request<T = unknown>({
    url = '',
    params = {},
  }: {
    url?: string;
    params?: Record<string, string | number | boolean>;
  }): Promise<T> {
    const search = new URLSearchParams({ APIToken: this.options.apiToken });
    for (const [key, value] of Object.entries(params)) {
      search.set(key, String(value));
    }

    const apiFullUrl = new URL(this.buildUrl(url));
    apiFullUrl.search = String(search);

    const redactedUrl = new URL(apiFullUrl);
    redactedUrl.searchParams.set('APIToken', '[REDACTED]');
    this.log.debug(`Request: `, redactedUrl.toString());

    return pRetry(
      async () => {
        const response = await fetch(apiFullUrl);
        if (!response.ok) {
          throw new EndpointError(
            `[GET ${apiFullUrl.pathname}] ${response.status} ${
              response.statusText
            }: ${await response.text()}`
          );
        }

        const data = (await response.json()) as T;
        this.log.verbose(`Response: `, data);
        return data;
      },
      { maxTimeout: 10000 }
    );
  }

  public buildUrl(path: string): string {
    const uri = new URL(this.options.url);
    uri.pathname = path;
    return uri.toString();
  }

  public async getSiteToken(): Promise<string> {
    return this.setup.then(({ siteToken }) => siteToken);
  }

  public async getSiteId(): Promise<string> {
    return this.setup.then(({ siteId }) => siteId);
  }

  /**
   * Returns the Agent download url (including API key in the URL)
   * @param arch
   * @param osType
   * @param fileExtension
   */
  public async getAgentDownloadUrl({
    arch,
    osType = 'linux',
    fileExtension = '.deb',
  }: Partial<{
    arch: 'x86_64' | 'aarch64';
    osType: 'linux';
    fileExtension: '.deb';
  }> = {}): Promise<string> {
    const archType = arch || { arm64: 'aarch64', x64: 'x86_64' }[process.arch as string];

    const { data: allPackages } = await this.request<S1AgentPackageListApiResponse>({
      url: this.API_AGENT_PACKAGES_PATH,
      params: {
        packageTypes: 'Agent',
        osTypes: osType,
        siteIds: await this.getSiteId(),
        fileExtension,
        limit: 5,
        sortBy: 'version',
        sortOrder: 'desc',
      },
    });

    let agentPackage: S1AgentPackage | undefined;

    // Finds the correct package for the arch
    for (const thisPackage of allPackages) {
      if (thisPackage.fileName.includes(`_${archType}_`)) {
        agentPackage = thisPackage;
        break;
      }
    }

    if (!agentPackage) {
      throw new Error(
        `Unable to find a package for Agent using: arch[${archType}], osType[${osType}], fileExtension[${fileExtension}]`
      );
    }

    this.log.info(
      `Using SentinelOne agent package v${agentPackage.version} [${agentPackage.fileName}]:\n${agentPackage.link}`
    );
    this.log.debug('Agent package: ', agentPackage);

    return `${agentPackage.link}?APIToken=${this.options.apiToken}`;
  }
}

interface InstallSentinelOneAgentOptions {
  hostVm: HostVm;
  s1Client: S1Client;
  log?: ToolingLog;
}

interface InstallSentinelOneAgentResponse {
  path: string;
  status: string;
}

/**
 * Installs the SentinelOne Agent (owned by SentinelOne) on the given VM
 * @param hostVm
 * @param s1Client
 * @param log
 */
export const installSentinelOneAgent = async ({
  hostVm,
  s1Client,
  log = createToolingLogger(),
}: InstallSentinelOneAgentOptions): Promise<InstallSentinelOneAgentResponse> => {
  log.info(`Installing SentinelOne agent to VM [${hostVm.name}]`);

  const installPath = '/opt/sentinelone/bin/sentinelctl';

  return log.indent(4, async () => {
    const [siteToken, agentUrl] = await Promise.all([
      s1Client.getSiteToken(),
      s1Client.getAgentDownloadUrl(),
    ]);

    log.debug(`siteToken[ ${siteToken} ]\nagentURL[ ${agentUrl} ]`);
    log.info(`Downloading SentinelOne agent`);
    await hostVm.exec(`curl ${agentUrl} -o sentinel.deb`);

    log.info(`Installing agent and starting service`);
    await hostVm.exec(`sudo dpkg -i sentinel.deb`);
    await hostVm.exec(`sudo ${installPath} management token set ${siteToken}`);
    await hostVm.exec(`sudo ${installPath} control start`);

    const status = (
      await pRetry(
        async () => {
          return hostVm.exec(`sudo ${installPath} control status`, { silent: true });
        },
        {
          onFailedAttempt: (error) => {
            log.debug(
              `Attempt ${error.attemptNumber} to get S1 agent status failed. There are ${error.retriesLeft} retries left.`
            );
          },
        }
      )
    ).stdout;

    try {
      // Generate an alert in SentinelOne (NOTE: this only works because there is a custom
      // rule setup in S1 to trigger alert on `nslookup`)
      const command = 'nslookup elastic.co';

      log?.info(`Triggering alert using command: ${command}`);
      await hostVm.exec(command);
    } catch (e) {
      log?.warning(`Attempted to generate an alert on SentinelOne host failed: ${e.message}`);
    }

    log.info('done');

    return {
      path: installPath,
      status,
    };
  });
};

interface CreateSentinelOneStackConnectorIfNeededOptions {
  kbnClient: KbnClient;
  log: ToolingLog;
  s1Url: string;
  s1ApiToken: string;
  name?: string;
}

export const createSentinelOneStackConnectorIfNeeded = async ({
  kbnClient,
  log,
  s1ApiToken,
  s1Url,
  name: _name,
}: CreateSentinelOneStackConnectorIfNeededOptions): Promise<void> => {
  const name =
    _name ?? `SentinelOne Dev instance (space: ${(await fetchActiveSpace(kbnClient)).id})`;
  const connector = await fetchConnectorByType(kbnClient, SENTINELONE_CONNECTOR_ID);

  if (connector) {
    log.debug(`Nothing to do. A connector for SentinelOne is already configured`);
    log.verbose(dump(connector));
    return;
  }

  log.info(`Creating SentinelOne Connector with name: ${name}`);

  await createConnector(kbnClient, {
    name,
    config: {
      url: s1Url,
    },
    secrets: {
      token: s1ApiToken,
    },
    connector_type_id: SENTINELONE_CONNECTOR_ID,
  });
};

export const createDetectionEngineSentinelOneRuleIfNeeded = async (
  kbnClient: KbnClient,
  log: ToolingLog,
  /** If defined, then the Index patterns used the SIEM rule will include this value */
  namespace?: string
): Promise<RuleResponse> => {
  const ruleName = 'Promote SentinelOne alerts';
  const tag = 'dev-script-run-sentinelone-host';
  const indexNamespace = namespace ? `-${namespace}` : '';
  const index = [
    `logs-sentinel_one.alert${indexNamespace}*`,
    `logs-sentinel_one.threat${indexNamespace}*`,
  ];
  const ruleQueryValue = 'sentinel_one.alert.agent.id:* OR sentinel_one.threat.agent.id:*';

  const { data } = await findRules(kbnClient, {
    filter: `alert.attributes.tags:("${tag}")`,
  });

  if (data.length) {
    log.info(
      `Detection engine rule for SentinelOne alerts already exists [${data[0].name}]. No need to create a new one.`
    );

    return data[0];
  }

  log.info(`Creating new detection engine rule named [${ruleName}] for SentinelOne`);

  const createdRule = await createRule(kbnClient, {
    index,
    query: ruleQueryValue,
    from: 'now-3660s',
    name: ruleName,
    description: `Created by dev script located at: ${__filename}`,
    tags: [tag],
  });

  log.verbose(dump(createdRule));

  return createdRule;
};

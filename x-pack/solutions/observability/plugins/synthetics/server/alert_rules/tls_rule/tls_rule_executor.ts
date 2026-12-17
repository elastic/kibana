/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type {
  SavedObjectsClientContract,
  SavedObjectsFindResult,
} from '@kbn/core-saved-objects-api-server';
import type { IUiSettingsClient, Logger } from '@kbn/core/server';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { TLSRuleParams } from '@kbn/response-ops-rule-params/synthetics_tls';
import moment from 'moment';
import { isEmpty } from 'lodash';
import { PROJECT_ROUTING_ORIGIN } from '@kbn/cps-server-utils';
import { getSyntheticsDynamicSettings } from '../../saved_objects/synthetics_settings';
import { syntheticsMonitorAttributes } from '../../../common/types/saved_objects';
import type { TLSRuleInspect } from '../../../common/runtime_types/alert_rules/common';
import { MonitorConfigRepository } from '../../services/monitor_config_repository';
import { FINAL_SUMMARY_FILTER } from '../../../common/constants/client_defaults';
import { formatFilterString } from '../common';
import type { SyntheticsServerSetup } from '../../types';
import { getSyntheticsCerts } from '../../queries/get_certs';
import { DYNAMIC_SETTINGS_DEFAULTS, SYNTHETICS_INDEX_PATTERN } from '../../../common/constants';
import { processMonitors } from '../../saved_objects/synthetics_monitor/process_monitors';
import type {
  CertResult,
  EncryptedSyntheticsMonitorAttributes,
  Ping,
} from '../../../common/runtime_types';
import { ConfigKey, MonitorTypeEnum } from '../../../common/runtime_types';
import type { SyntheticsMonitorClient } from '../../synthetics_service/synthetics_monitor/synthetics_monitor_client';
import { AlertConfigKey } from '../../../common/constants/monitor_management';
import { SyntheticsEsClient } from '../../lib';
import { queryFilterMonitors } from '../status_rule/queries/filter_monitors';
import { parseArrayFilters, parseLocationFilter } from '../../routes/common';

export class TLSRuleExecutor {
  previousStartedAt: Date | null;
  params: TLSRuleParams;
  esClient: SyntheticsEsClient;
  soClient: SavedObjectsClientContract;
  server: SyntheticsServerSetup;
  syntheticsMonitorClient: SyntheticsMonitorClient;
  monitors: Array<SavedObjectsFindResult<EncryptedSyntheticsMonitorAttributes>> = [];
  monitorConfigRepository: MonitorConfigRepository;
  logger: Logger;
  spaceId: string;
  ruleName: string;

  constructor(
    previousStartedAt: Date | null,
    p: TLSRuleParams,
    soClient: SavedObjectsClientContract,
    scopedClient: ElasticsearchClient,
    server: SyntheticsServerSetup,
    syntheticsMonitorClient: SyntheticsMonitorClient,
    spaceId: string,
    ruleName: string,
    uiSettingsClient?: IUiSettingsClient
  ) {
    this.previousStartedAt = previousStartedAt;
    this.params = p;
    this.soClient = soClient;
    this.esClient = new SyntheticsEsClient(this.soClient, scopedClient, {
      heartbeatIndices: SYNTHETICS_INDEX_PATTERN,
      uiSettingsClient,
      ...(server.isCpsEnabled ? { projectRouting: PROJECT_ROUTING_ORIGIN } : {}),
    });
    this.server = server;
    this.syntheticsMonitorClient = syntheticsMonitorClient;
    this.monitorConfigRepository = new MonitorConfigRepository(
      soClient,
      server.encryptedSavedObjects.getClient()
    );
    this.logger = server.logger;
    this.spaceId = spaceId;
    this.ruleName = ruleName;
  }

  debug(message: string) {
    this.logger.debug(`[TLS Rule Executor][${this.ruleName}] ${message}`);
  }

  async getMonitors() {
    const HTTP_OR_TCP = `${syntheticsMonitorAttributes}.${ConfigKey.MONITOR_TYPE}: http or ${syntheticsMonitorAttributes}.${ConfigKey.MONITOR_TYPE}: tcp`;

    // Lightweight HTTP/TCP monitors expose a per-monitor "TLS alert" toggle, so
    // we keep gating them on it. This clause is intentionally byte-for-byte the
    // previous behavior so existing rules are undisturbed (asserted by tests).
    const lightweightFilter = `${syntheticsMonitorAttributes}.${AlertConfigKey.TLS_ENABLED}: true and (${HTTP_OR_TCP})`;

    // Browser monitors have no TLS-alert toggle in the UI, so their inclusion is
    // governed entirely by the rule-level `includeBrowserCerts` flag plus the
    // monitor/tag/location/project filters applied below. When the flag is off
    // the filter remains exactly the lightweight one.
    const baseFilter = this.params.includeBrowserCerts
      ? `(${lightweightFilter}) or (${syntheticsMonitorAttributes}.${ConfigKey.MONITOR_TYPE}: ${MonitorTypeEnum.BROWSER})`
      : lightweightFilter;

    const configIds = await queryFilterMonitors({
      spaceId: this.spaceId,
      esClient: this.esClient,
      soClient: this.soClient,
      ruleParams: this.params,
    });

    if (this.params.kqlQuery && isEmpty(configIds)) {
      this.debug(`No monitor found with the given KQL query ${this.params.kqlQuery}`);
      return processMonitors([]);
    }

    const locationIds = await parseLocationFilter(
      {
        savedObjectsClient: this.soClient,
        server: this.server,
        syntheticsMonitorClient: this.syntheticsMonitorClient,
      },
      this.params.locations
    );

    const { filtersStr } = parseArrayFilters({
      configIds,
      filter: baseFilter,
      tags: this.params?.tags,
      locations: locationIds,
      monitorTypes: this.params?.monitorTypes,
      monitorQueryIds: this.params?.monitorIds,
      projects: this.params?.projects,
    });

    this.monitors = await this.monitorConfigRepository.getAll({
      filter: filtersStr,
    });

    this.debug(
      `Found ${this.monitors.length} monitors for params ${JSON.stringify(
        this.params
      )} | parsed location filter is ${JSON.stringify(locationIds)} `
    );

    const { enabledMonitorQueryIds } = processMonitors(this.monitors);

    return {
      enabledMonitorQueryIds,
    };
  }

  async getExpiredCertificates() {
    const { enabledMonitorQueryIds } = await this.getMonitors();

    const dynamicSettings = await getSyntheticsDynamicSettings(this.soClient);

    const expiryThreshold =
      this.params.certExpirationThreshold ??
      dynamicSettings?.certExpirationThreshold ??
      DYNAMIC_SETTINGS_DEFAULTS.certExpirationThreshold;

    const ageThreshold =
      this.params.certAgeThreshold ??
      dynamicSettings?.certAgeThreshold ??
      DYNAMIC_SETTINGS_DEFAULTS.certAgeThreshold;

    const absoluteExpirationThreshold = moment().add(expiryThreshold, 'd').valueOf();
    const absoluteAgeThreshold = moment().subtract(ageThreshold, 'd').valueOf();

    if (enabledMonitorQueryIds.length === 0) {
      return {
        latestPings: [],
        certs: [],
        total: 0,
        foundCerts: false,
        expiryThreshold,
        ageThreshold,
        absoluteExpirationThreshold,
        absoluteAgeThreshold,
      };
    }

    let filters: QueryDslQueryContainer | undefined;

    if (this.params.search) {
      filters = await formatFilterString(this.esClient, undefined, this.params.search);
    }

    const { certs, total }: CertResult = await getSyntheticsCerts({
      syntheticsEsClient: this.esClient,
      pageIndex: 0,
      size: 1000,
      notValidAfter: `now+${expiryThreshold}d`,
      notValidBefore: `now-${ageThreshold}d`,
      sortBy: 'common_name',
      direction: 'desc',
      filters,
      monitorIds: enabledMonitorQueryIds,
      // Browser-certificate evaluation. When `includeBrowserCerts` is off these
      // are all undefined/empty, so the query collapses on the sha256
      // fingerprint exactly as before (lightweight-only behavior preserved).
      includeBrowserCerts: this.params.includeBrowserCerts,
      certOrigin: this.params.certOrigin,
      browserResourceTypes: this.params.browserResourceTypes,
      issuers: this.params.issuers,
    });

    this.debug(
      `Found ${certs.length} certificates: ` + certs.map((cert) => cert.sha256).join(', ')
    );

    const latestPings = await this.getLatestPingsForMonitors(certs);

    const foundCerts = total > 0;

    return {
      latestPings,
      foundCerts,
      total,
      expiryThreshold,
      ageThreshold,
      absoluteExpirationThreshold,
      absoluteAgeThreshold,
      certs: this.filterOutResolvedCerts(certs, latestPings),
    };
  }

  filterOutResolvedCerts(certs: CertResult['certs'], latestPings: TLSLatestPing[]) {
    const latestPingsMap = new Map<string, TLSLatestPing>();
    latestPings.forEach((ping) => {
      latestPingsMap.set(ping.config_id!, ping);
    });
    return certs.filter((cert) => {
      // The "resolved" check compares against the monitor's latest summary ping,
      // which only carries TLS for lightweight HTTP/TCP monitors. Browser
      // certificates live on per-resource network events (not summary pings) and
      // a single config emits many of them, so this per-config comparison does
      // not apply. Their recovery is driven by the alerting framework instead
      // (the cert id simply stops being reported once it is no longer expiring).
      if (!cert.sha256) {
        return true;
      }
      const lPing = latestPingsMap.get(cert.configId);
      if (!lPing) {
        return true;
      }
      return moment(lPing['@timestamp']).isBefore(cert['@timestamp']);
    });
  }
  async getLatestPingsForMonitors(certs: CertResult['certs']) {
    if (certs.length === 0) {
      return [];
    }
    const configIds = certs.map((cert) => cert.configId);
    const certIds = certs
      .map((cert) => cert.sha256)
      .filter((sha256): sha256 is string => sha256 !== undefined);
    const { body } = await this.esClient.search({
      query: {
        bool: {
          filter: [
            {
              range: {
                '@timestamp': {
                  gte: 'now-1d',
                  lt: 'now',
                },
              },
            },
            {
              terms: {
                config_id: configIds,
              },
            },
            FINAL_SUMMARY_FILTER,
          ],
          must_not: {
            bool: {
              filter: [
                {
                  terms: {
                    'tls.server.hash.sha256': certIds,
                  },
                },
              ],
            },
          },
        },
      },
      collapse: {
        field: 'config_id',
      },
      _source: ['@timestamp', 'monitor', 'url', 'config_id', 'tls'],
      sort: [
        {
          '@timestamp': {
            order: 'desc',
          },
        },
      ],
    });

    return body.hits.hits.map((hit) => hit._source as TLSLatestPing);
  }
  getRuleThresholdOverview = async (): Promise<TLSRuleInspect> => {
    await this.getMonitors();
    return {
      monitors: this.monitors.map((monitor) => ({
        id: monitor.id,
        name: monitor.attributes.name,
        type: monitor.attributes.type,
      })),
    } as TLSRuleInspect; // The returned object is cast to TLSRuleInspect because the AlertOverviewStatus is not included. The AlertOverviewStatus is probably not used in the frontend, we should check if it is still needed
  };
}

export type TLSLatestPing = Pick<Ping, '@timestamp' | 'monitor' | 'url' | 'tls' | 'config_id'>;

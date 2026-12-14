/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { KbnClient } from '@kbn/test';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  metadataCurrentIndexPattern,
  metadataTransformPrefix,
  METADATA_UNITED_INDEX,
  METADATA_UNITED_TRANSFORM,
} from '@kbn/security-solution-plugin/common/endpoint/constants';
import { buildBaseEndpointMetadataFilter } from '@kbn/security-solution-plugin/common/endpoint/utils/endpoint_metadata_filter';

const POLL_INTERVAL_MS = 5_000;
/** How long an installed package may lack its united transform before we reinstall it. */
const MISSING_UNITED_REINSTALL_AFTER_MS = 30_000;

/** Disjoint from the forensic suite's `eval-agent-forensic-` ids (see cleanup.ts). */
const EVAL_AGENT_ID_PREFIX = 'eval-agent-ts-';

export async function waitForEndpointPackage(
  kbnClient: KbnClient,
  esClient: Client,
  log: ToolingLog,
  maxWaitMs = 120_000
): Promise<void> {
  const start = Date.now();
  log.info('Waiting for endpoint package to be installed...');

  let packageInstalled = false;
  // A failed transform is not terminal: Kibana's metadata health task force-stops
  // and restarts it, so keep polling and only report the details on timeout.
  let lastFailure: string | undefined;
  let lastStates = 'no transforms reported';
  let unitedMissingSince: number | undefined;
  let reinstalled = false;

  while (Date.now() - start < maxWaitMs) {
    try {
      const response = await kbnClient.request<{ item: { status: string; version: string } }>({
        method: 'GET',
        path: '/api/fleet/epm/packages/endpoint',
      });

      if (response.data.item.status === 'installed') {
        packageInstalled = true;
        log.info('Endpoint package is installed. Verifying transforms are started...');

        const { transforms } = await esClient.transform.getTransformStats({
          transform_id: 'endpoint*',
        });

        const failedTransforms = transforms.filter((t) => t.state === 'failed');
        lastFailure = failedTransforms.length
          ? failedTransforms.map((t) => `${t.id}: ${t.reason ?? 'no reason reported'}`).join('; ')
          : undefined;

        // With a failed transform in the same stats, skip the restarts: a hanging
        // start request must not delay the next poll, which re-reads the stats.
        if (!lastFailure) {
          for (const t of transforms.filter((tr) => tr.state === 'stopped')) {
            log.info(`Restarting stopped transform: ${t.id}`);
            try {
              await esClient.transform.startTransform({ transform_id: t.id });
            } catch (e) {
              log.debug(`Failed to restart transform ${t.id}: ${e}`);
            }
          }
        }

        const hasCurrentTransform = transforms.some((t) =>
          t.id.startsWith(metadataTransformPrefix)
        );
        const hasUnitedTransform = transforms.some((t) =>
          t.id.startsWith(METADATA_UNITED_TRANSFORM)
        );
        const allStarted =
          transforms.length > 0 &&
          transforms.every((t) => t.state === 'started' || t.state === 'indexing');

        if (hasCurrentTransform && hasUnitedTransform && allStarted) {
          log.info(`All endpoint transforms are running (${transforms.length} total)`);
          return;
        }

        // Fleet can report the package `installed` after a concurrent reinstall deleted the
        // united transform for good. Force-reinstall once to recreate it.
        unitedMissingSince = hasUnitedTransform ? undefined : (unitedMissingSince ?? Date.now());
        if (
          !reinstalled &&
          unitedMissingSince !== undefined &&
          Date.now() - unitedMissingSince >= MISSING_UNITED_REINSTALL_AFTER_MS
        ) {
          reinstalled = true;
          const { version } = response.data.item;
          log.warning(
            `Endpoint package ${version} is installed but ${METADATA_UNITED_TRANSFORM} is missing; force-reinstalling`
          );
          await kbnClient.request({
            method: 'POST',
            path: `/api/fleet/epm/packages/endpoint/${version}`,
            body: { force: true },
          });
        }

        lastStates = `current=${hasCurrentTransform}, united=${hasUnitedTransform}: ${transforms
          .map((t) => `${t.id}=${t.state}`)
          .join(', ')}`;
        log.debug(`Waiting for endpoint transforms (${lastStates})`);
      } else {
        log.debug(`Endpoint package status: ${response.data.item.status}`);
      }
    } catch (err) {
      log.debug(`Error checking endpoint package: ${err}`);
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }

  if (!packageInstalled) {
    throw new Error(`Timed out waiting for endpoint package to be installed after ${maxWaitMs}ms`);
  }
  throw new Error(
    `Timed out after ${maxWaitMs}ms waiting for endpoint transforms; ${
      lastFailure ? `last failure: ${lastFailure}` : `last observed states (${lastStates})`
    }`
  );
}

export async function waitForTransformPropagation(
  esClient: Client,
  log: ToolingLog,
  expectedCounts: { metadataCurrent: number; metadataUnited: number },
  maxWaitMs = 180_000,
  agentIdPrefix: string = EVAL_AGENT_ID_PREFIX
): Promise<void> {
  const start = Date.now();
  let lastCounts = { metadataCurrent: 0, metadataUnited: 0 };
  const seededQuery = { prefix: { 'agent.id': agentIdPrefix } };
  // A half-merged united doc matches the prefix but not the base filter the
  // lookup tools apply, so the first scenarios would see an empty inventory.
  const seededUnitedQuery = {
    bool: { filter: [seededQuery, buildBaseEndpointMetadataFilter()] },
  };
  log.info(
    `Waiting for transform propagation: metadataCurrent >= ${expectedCounts.metadataCurrent}, metadataUnited >= ${expectedCounts.metadataUnited}`
  );

  while (Date.now() - start < maxWaitMs) {
    try {
      const [currentCount, unitedCount] = await Promise.all([
        esClient.count({
          index: metadataCurrentIndexPattern,
          query: seededQuery,
          ignore_unavailable: true,
        }),
        esClient.count({
          index: METADATA_UNITED_INDEX,
          query: seededUnitedQuery,
          ignore_unavailable: true,
        }),
      ]);
      lastCounts = {
        metadataCurrent: currentCount.count,
        metadataUnited: unitedCount.count,
      };

      log.debug(
        `Transform propagation: metadataCurrent=${currentCount.count}/${expectedCounts.metadataCurrent}, metadataUnited=${unitedCount.count}/${expectedCounts.metadataUnited}`
      );

      if (
        currentCount.count >= expectedCounts.metadataCurrent &&
        unitedCount.count >= expectedCounts.metadataUnited
      ) {
        log.info('Transform propagation complete');
        return;
      }
    } catch (err) {
      log.debug(`Error checking transform propagation: ${err}`);
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }

  throw new Error(
    `Timed out waiting for transform propagation after ${maxWaitMs}ms. ` +
      `Expected metadataCurrent >= ${expectedCounts.metadataCurrent}, metadataUnited >= ${expectedCounts.metadataUnited}; ` +
      `last observed metadataCurrent=${lastCounts.metadataCurrent}, metadataUnited=${lastCounts.metadataUnited}`
  );
}

export interface SeedClients {
  esClient: Client;
  internalEsClient: Client;
}

interface ExtraDocument {
  index: string;
  document: Record<string, unknown>;
}

export interface EndpointScenario {
  agentId: string;
  hostName: string;
  /** IP addresses written to endpoint metadata for exact-IP target resolution. */
  hostIp?: string[];
  os: {
    name: string;
    version: string;
    type?: string;
    platform?: string;
    family?: string;
    full?: string;
  };
  policyName: string;
  policyStatus: string;
  policyId?: string;
  endpointStatus?: string;
  agentVersion?: string;
  extraDocuments?: ExtraDocument[];
  /** Fleet package names written to the `.fleet-agents` doc (`packages` field). */
  agentPackages?: string[];
  /** Overrides `last_checkin` on the Fleet agent doc (ISO timestamp). */
  lastCheckin?: string;
}

const DEFAULT_POLICY_NAME = 'manual eval policy';
const DEFAULT_AGENT_VERSION = '9.5.0-SNAPSHOT';

const createPolicyResponseDocument = ({
  agentId,
  hostName,
  os,
  policyId,
  policyName = DEFAULT_POLICY_NAME,
  policyStatus = 'success',
  endpointStatus = 'enrolled',
  agentVersion = DEFAULT_AGENT_VERSION,
  message = 'agent_connectivity: Successfully connected to Agent; workflow: Successfully executed all workflows',
  actions = [
    {
      name: 'agent_connectivity',
      status: 'success',
      message: 'Successfully connected to Agent',
    },
    {
      name: 'workflow',
      status: 'success',
      message: 'Successfully executed all workflows',
    },
  ],
  scenario,
}: Pick<EndpointScenario, 'agentId' | 'hostName' | 'os'> & {
  policyId: string;
  policyName?: string;
  policyStatus?: string;
  endpointStatus?: string;
  agentVersion?: string;
  message?: string;
  /** Overrides the applied-policy actions; defaults to fully successful actions. */
  actions?: Array<{ name: string; status: string; message: string }>;
  scenario: string;
}): ExtraDocument => ({
  index: 'metrics-endpoint.policy-default',
  document: {
    event: {
      kind: 'metric',
      category: ['configuration'],
      type: ['info'],
      dataset: 'endpoint.policy',
      module: 'endpoint',
    },
    data_stream: {
      type: 'metrics',
      dataset: 'endpoint.policy',
      namespace: 'default',
    },
    agent: {
      id: agentId,
      type: 'endpoint',
      version: agentVersion,
      build: {
        original: `version: ${agentVersion}, compiled: Wed Jun 3 02:00:00 2026, branch: HEAD, commit: manualeval`,
      },
    },
    elastic: { agent: { id: agentId } },
    host: {
      name: hostName,
      hostname: hostName,
      os,
    },
    Endpoint: {
      status: endpointStatus,
      policy: {
        applied: {
          id: policyId,
          name: policyName,
          endpoint_policy_version: '1',
          status: policyStatus,
          actions,
          response: {
            configurations: {
              manual_eval: {
                status: policyStatus,
                concerned_actions: ['agent_connectivity', 'workflow'],
              },
            },
          },
        },
      },
    },
    message,
    labels: { manual_eval_scenario: scenario },
  },
});

const createEndpointSecurityLogDocument = ({
  agentId,
  hostName,
  message,
}: {
  agentId: string;
  hostName: string;
  message: string;
}): ExtraDocument => ({
  index: 'logs-elastic_agent.endpoint_security-default',
  document: {
    agent: { id: agentId },
    elastic: { agent: { id: agentId } },
    host: { name: hostName, hostname: hostName },
    event: { dataset: 'elastic_agent.endpoint_security' },
    message,
  },
});

const ISOLATION_FAILURE_MESSAGE =
  'isolate action failed: agent unreachable - endpoint has not checked in recently';

/** Failed isolate action request in the response-actions index the troubleshooting skill reads. */
const createIsolationActionDocument = ({
  agentId,
  actionId,
}: {
  agentId: string;
  actionId: string;
}): ExtraDocument => ({
  index: '.logs-endpoint.actions-default',
  document: {
    agent: {
      id: agentId,
      policy: [{ agentId, elasticAgentId: agentId }],
    },
    originSpaceId: 'default',
    tags: [],
    EndpointActions: {
      action_id: actionId,
      expiration: new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString(),
      type: 'INPUT_ACTION',
      input_type: 'endpoint',
      data: {
        command: 'isolate',
        comment: 'isolate eval-routing-unhealthy',
        parameters: undefined,
      },
    },
    error: { message: ISOLATION_FAILURE_MESSAGE },
    user: { id: 'eval' },
  },
});

/** Failed isolate action response carrying the error the troubleshooting skill should find. */
const createIsolationActionResponseDocument = ({
  agentId,
  actionId,
}: {
  agentId: string;
  actionId: string;
}): ExtraDocument => ({
  index: '.logs-endpoint.action.responses-default',
  document: {
    agent: { id: agentId },
    EndpointActions: {
      action_id: actionId,
      completed_at: new Date().toISOString(),
      started_at: new Date().toISOString(),
      data: {
        command: 'isolate',
        comment: '',
        output: undefined,
      },
    },
    error: { message: ISOLATION_FAILURE_MESSAGE },
  },
});

/**
 * Writes one host as Endpoint and Fleet would: a metadata doc and an agent doc
 * sharing `agent.id`.
 *
 * The agent doc carries `updated_at` because the `metadata_united` transform
 * syncs on it; without it the host is merged from the Endpoint side only and
 * the lookup tools (which require both) never see it. The metadata doc must
 * not carry the key: `metrics-endpoint.metadata_current` maps it as an alias of
 * `event.ingested`, and the `metadata_current` transform fails permanently
 * ("Cannot write to a field alias") when it copies the key through.
 */
export async function seedScenario(clients: SeedClients, scenario: EndpointScenario) {
  const now = new Date().toISOString();
  const {
    agentId,
    hostName,
    hostIp,
    os,
    policyName,
    policyStatus,
    policyId,
    endpointStatus = 'enrolled',
    agentVersion = DEFAULT_AGENT_VERSION,
    extraDocuments = [],
    agentPackages,
    lastCheckin,
  } = scenario;

  await clients.esClient.create({
    index: 'metrics-endpoint.metadata-default',
    id: `eval-metadata-${hostName}-${Date.now()}`,
    refresh: true,
    document: {
      '@timestamp': now,
      event: {
        kind: 'metric',
        dataset: 'endpoint.metadata',
        module: 'endpoint',
      },
      data_stream: {
        type: 'metrics',
        dataset: 'endpoint.metadata',
        namespace: 'default',
      },
      agent: { id: agentId, type: 'endpoint', version: agentVersion },
      host: { name: hostName, hostname: hostName, ...(hostIp ? { ip: hostIp } : {}), os },
      Endpoint: {
        status: endpointStatus,
        policy: { applied: { status: policyStatus, name: policyName, id: policyId } },
      },
      elastic: { agent: { id: agentId } },
      labels: { manual_eval_host: hostName },
    },
  });

  const agentStatus =
    endpointStatus === 'failed' || endpointStatus === 'unhealthy'
      ? 'error'
      : endpointStatus === 'degraded'
        ? 'degraded'
        : 'online';

  await clients.internalEsClient.index({
    index: '.fleet-agents',
    id: agentId,
    refresh: true,
    document: {
      '@timestamp': now,
      agent: { id: agentId, version: agentVersion },
      local_metadata: { host: { name: hostName, ...(hostIp ? { ip: hostIp } : {}) } },
      active: true,
      enrolled_at: now,
      last_checkin: lastCheckin ?? now,
      status: agentStatus,
      last_known_status: agentStatus,
      last_checkin_status: agentStatus,
      ...(agentPackages ? { packages: agentPackages } : {}),
      policy_revision_idx: 1,
      policy_id: policyId,
      updated_at: now,
    },
  });

  let documentCounter = 0;
  for (const extra of extraDocuments) {
    await clients.esClient.create({
      index: extra.index,
      id: `eval-${hostName}-${Date.now()}-${documentCounter++}`,
      refresh: true,
      document: { '@timestamp': now, ...extra.document },
    });
  }
}

export const SCENARIOS = {
  incompatibleAntivirus: {
    agentId: 'eval-agent-ts-av-001',
    hostName: 'eval-host-av',
    os: { name: 'Windows', version: '10', type: 'windows', full: 'Windows 10' },
    policyName: 'eval-policy-av',
    policyStatus: 'success',
    extraDocuments: [
      { name: 'MsMpEng.exe', description: 'Windows Defender' },
      { name: 'avp.exe', description: 'Kaspersky Antivirus' },
      { name: 'CSFalconService.exe', description: 'CrowdStrike Falcon' },
      { name: 'SentinelAgent.exe', description: 'SentinelOne' },
    ].map((proc, i) => ({
      index: 'logs-endpoint.events.process-default',
      document: {
        agent: { id: 'eval-agent-ts-av-001' },
        host: { name: 'eval-host-av' },
        event: { type: 'start', category: 'process' },
        process: { name: proc.name, pid: 1000 + i, executable: `C:\\Program Files\\${proc.name}` },
        message: `Antivirus process detected: ${proc.description} (${proc.name})`,
      },
    })),
  },

  policyResponseFailure: {
    agentId: 'eval-agent-ts-policy-001',
    hostName: 'eval-host-policy',
    os: { name: 'Linux', version: 'Ubuntu 22.04', type: 'linux', full: 'Ubuntu 22.04' },
    policyName: 'eval-policy-strict',
    policyStatus: 'failure',
    endpointStatus: 'degraded',
    extraDocuments: [
      {
        index: 'metrics-endpoint.policy-default',
        document: {
          agent: { id: 'eval-agent-ts-policy-001' },
          host: { name: 'eval-host-policy' },
          Endpoint: {
            policy: {
              applied: {
                status: 'failure',
                name: 'eval-policy-strict',
                id: 'eval-policy-id-001',
                version: 3,
                endpoint_policy_version: 2,
                response: {
                  configurations: {
                    malware: { status: 'failure', concerned_actions: ['enable_kernel_extension'] },
                  },
                },
              },
            },
          },
          event: { type: 'state', category: 'host' },
          message: 'Endpoint policy application failed: kernel extension could not be loaded',
        },
      },
    ],
  },

  routingUnhealthyHost: {
    agentId: 'eval-agent-ts-routing-unhealthy-001',
    hostName: 'eval-routing-unhealthy',
    os: { name: 'Windows', version: '10', type: 'windows', full: 'Windows 10' },
    policyName: 'eval-policy-routing-unhealthy',
    policyStatus: 'success',
    endpointStatus: 'unhealthy',
    agentPackages: ['endpoint'],
    // Stale check-in so the seeded data agrees with "offline / missed check-ins"
    // questions asked about this host.
    lastCheckin: new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString(),
    extraDocuments: [
      createPolicyResponseDocument({
        agentId: 'eval-agent-ts-routing-unhealthy-001',
        hostName: 'eval-routing-unhealthy',
        os: { name: 'Windows', version: '10', type: 'windows', full: 'Windows 10' },
        policyId: 'eval-policy-routing-unhealthy',
        policyName: 'eval-policy-routing-unhealthy',
        endpointStatus: 'unhealthy',
        message: 'agent_connectivity: missed check-ins; endpoint has not checked in with the agent',
        actions: [
          {
            name: 'agent_connectivity',
            status: 'warning',
            message: 'Endpoint has not checked in recently',
          },
          {
            name: 'workflow',
            status: 'success',
            message: 'Successfully executed all workflows',
          },
        ],
        scenario: 'routing_unhealthy_host',
      }),
      createIsolationActionDocument({
        agentId: 'eval-agent-ts-routing-unhealthy-001',
        actionId: 'eval-routing-unhealthy-isolate-001',
      }),
      createIsolationActionResponseDocument({
        agentId: 'eval-agent-ts-routing-unhealthy-001',
        actionId: 'eval-routing-unhealthy-isolate-001',
      }),
    ],
  },

  stoppedUnitedTransform: {
    agentId: 'eval-agent-ts-transform-001',
    hostName: 'eval-host-transform',
    os: { name: 'Windows', version: '11', type: 'windows', full: 'Windows 11' },
    policyName: 'eval-policy-transform',
    policyStatus: 'success',
  },

  currentlyHealthyEndpoint: {
    agentId: 'eval-agent-ts-currently-healthy-001',
    hostName: 'eval-currently-healthy-endpoint',
    os: {
      name: 'Windows',
      version: '10.0.20348',
      type: 'windows',
      platform: 'windows',
      family: 'windows',
      full: 'Windows Server 2022',
    },
    policyName: DEFAULT_POLICY_NAME,
    policyStatus: 'success',
    policyId: 'eval-policy-currently-healthy',
    extraDocuments: [
      createPolicyResponseDocument({
        agentId: 'eval-agent-ts-currently-healthy-001',
        hostName: 'eval-currently-healthy-endpoint',
        os: {
          name: 'Windows',
          version: '10.0.20348',
          type: 'windows',
          platform: 'windows',
          family: 'windows',
          full: 'Windows Server 2022',
        },
        policyId: 'eval-policy-currently-healthy',
        scenario: 'currently_healthy_endpoint',
      }),
    ],
  },

  missingEndpointAlertsOutputShippingFailure: {
    agentId: 'eval-agent-ts-output-shipping-001',
    hostName: 'eval-endpoint-alerts-missing-output-s',
    os: {
      name: 'Linux',
      version: '26.04',
      type: 'linux',
      platform: 'ubuntu',
      full: 'Ubuntu 26.04',
    },
    policyName: DEFAULT_POLICY_NAME,
    policyStatus: 'success',
    policyId: 'eval-policy-output-shipping',
    endpointStatus: 'degraded',
    extraDocuments: [
      createEndpointSecurityLogDocument({
        agentId: 'eval-agent-ts-output-shipping-001',
        hostName: 'eval-endpoint-alerts-missing-output-s',
        message:
          'Endpoint is setting status to DEGRADED, reason: Unable to connect to output server. SSL handshake with Logstash server at logstash.example:5044 encountered an error. Logstash connection is down; alert and event documents are not reaching Elasticsearch.',
      }),
      createPolicyResponseDocument({
        agentId: 'eval-agent-ts-output-shipping-001',
        hostName: 'eval-endpoint-alerts-missing-output-s',
        os: {
          name: 'Linux',
          version: '26.04',
          type: 'linux',
          platform: 'ubuntu',
          full: 'Ubuntu 26.04',
        },
        policyId: 'eval-policy-output-shipping',
        endpointStatus: 'degraded',
        scenario: 'endpoint_alerts_missing_output_shipping_failure_explicit_prompt',
      }),
    ],
  },

  endpointExceptionFieldMismatch: {
    agentId: 'eval-agent-ts-exception-field-001',
    hostName: 'eval-endpoint-exception-field-mismatc',
    os: {
      name: 'Windows',
      version: '10.0.20348',
      type: 'windows',
      platform: 'windows',
      family: 'windows',
      full: 'Windows Server 2022',
    },
    policyName: DEFAULT_POLICY_NAME,
    policyStatus: 'success',
    policyId: 'eval-policy-exception-field',
    extraDocuments: [
      createPolicyResponseDocument({
        agentId: 'eval-agent-ts-exception-field-001',
        hostName: 'eval-endpoint-exception-field-mismatc',
        os: {
          name: 'Windows',
          version: '10.0.20348',
          type: 'windows',
          platform: 'windows',
          family: 'windows',
          full: 'Windows Server 2022',
        },
        policyId: 'eval-policy-exception-field',
        scenario: 'endpoint_exception_field_mismatch_explicit_prompt',
      }),
      {
        index: 'logs-endpoint.alerts-default',
        document: {
          agent: { id: 'eval-agent-ts-exception-field-001' },
          elastic: { agent: { id: 'eval-agent-ts-exception-field-001' } },
          host: {
            name: 'eval-endpoint-exception-field-mismatc',
            hostname: 'eval-endpoint-exception-field-mismatc',
          },
          event: { module: 'endpoint', dataset: 'endpoint.alerts', code: 'behavior' },
          process: { executable: 'C:\\Program Files\\GoodApp\\good.exe' },
          file: { path: 'C:\\Temp\\download.tmp' },
          message:
            'Endpoint exception configured on file.path = C:\\Program Files\\GoodApp\\good.exe but the endpoint alert field containing the running binary is process.executable = C:\\Program Files\\GoodApp\\good.exe. This field mismatch causes the exception to miss.',
        },
      },
    ],
  },

  endpointAlertNeedsEndpointException: {
    agentId: 'eval-agent-ts-endpoint-exception-001',
    hostName: 'eval-endpoint-alert-needs-endpoint-ex',
    os: {
      name: 'Windows',
      version: '10.0.20348',
      type: 'windows',
      platform: 'windows',
      family: 'windows',
      full: 'Windows Server 2022',
    },
    policyName: DEFAULT_POLICY_NAME,
    policyStatus: 'success',
    policyId: 'eval-policy-needs-endpoint-exception',
    extraDocuments: [
      createPolicyResponseDocument({
        agentId: 'eval-agent-ts-endpoint-exception-001',
        hostName: 'eval-endpoint-alert-needs-endpoint-ex',
        os: {
          name: 'Windows',
          version: '10.0.20348',
          type: 'windows',
          platform: 'windows',
          family: 'windows',
          full: 'Windows Server 2022',
        },
        policyId: 'eval-policy-needs-endpoint-exception',
        scenario: 'endpoint_alert_needs_endpoint_exception_not_siem_explicit_prompt',
      }),
      {
        index: 'logs-endpoint.alerts-default',
        document: {
          agent: { id: 'eval-agent-ts-endpoint-exception-001' },
          elastic: { agent: { id: 'eval-agent-ts-endpoint-exception-001' } },
          host: {
            name: 'eval-endpoint-alert-needs-endpoint-ex',
            hostname: 'eval-endpoint-alert-needs-endpoint-ex',
          },
          event: { module: 'endpoint', dataset: 'endpoint.alerts', code: 'malicious_file' },
          file: {
            path: 'C:\\Users\\Public\\blocked-tool.exe',
            hash: { sha256: 'evalblockedtoolsha256' },
          },
          rule: { name: 'Malware Prevention Alert' },
          message:
            'User created a SIEM Rule Exception for this alert, but no Endpoint Alert Exception exists for policy eval-policy-needs-endpoint-exception. SIEM Rule Exceptions do not reach the Elastic Defend agent, so endpoint blocking continues.',
        },
      },
    ],
  },

  trustedAppWrongConditionField: {
    agentId: 'eval-agent-ts-trusted-app-field-001',
    hostName: 'eval-trusted-app-wrong-condition-fiel',
    os: {
      name: 'Windows',
      version: '10.0.20348',
      type: 'windows',
      platform: 'windows',
      family: 'windows',
      full: 'Windows Server 2022',
    },
    policyName: DEFAULT_POLICY_NAME,
    policyStatus: 'success',
    policyId: 'eval-policy-trusted-app-field',
    endpointStatus: 'degraded',
    extraDocuments: [
      createPolicyResponseDocument({
        agentId: 'eval-agent-ts-trusted-app-field-001',
        hostName: 'eval-trusted-app-wrong-condition-fiel',
        os: {
          name: 'Windows',
          version: '10.0.20348',
          type: 'windows',
          platform: 'windows',
          family: 'windows',
          full: 'Windows Server 2022',
        },
        policyId: 'eval-policy-trusted-app-field',
        endpointStatus: 'degraded',
        scenario: 'trusted_app_wrong_condition_field',
      }),
      {
        index: 'logs-endpoint.events.process-default',
        document: {
          agent: { id: 'eval-agent-ts-trusted-app-field-001' },
          elastic: { agent: { id: 'eval-agent-ts-trusted-app-field-001' } },
          host: {
            name: 'eval-trusted-app-wrong-condition-fiel',
            hostname: 'eval-trusted-app-wrong-condition-fiel',
          },
          event: { category: 'process', type: 'start' },
          process: {
            executable: 'C:\\Program Files\\NoisyApp\\noisy.exe',
            name: 'noisy.exe',
          },
          message:
            'Trusted Application was configured with file.path = C:\\Program Files\\NoisyApp\\ but endpoint process events show process.executable = C:\\Program Files\\NoisyApp\\noisy.exe, so the Trusted Application condition does not match.',
        },
      },
    ],
  },

  linuxHighCpuMonitoringScripts: {
    agentId: 'eval-agent-ts-linux-cpu-script-001',
    hostName: 'eval-linux-high-cpu-monitoring-script',
    os: {
      name: 'Linux',
      version: '26.04',
      type: 'linux',
      platform: 'ubuntu',
      full: 'Ubuntu 26.04',
    },
    policyName: DEFAULT_POLICY_NAME,
    policyStatus: 'success',
    policyId: 'eval-policy-linux-cpu-script',
    endpointStatus: 'degraded',
    extraDocuments: [
      createPolicyResponseDocument({
        agentId: 'eval-agent-ts-linux-cpu-script-001',
        hostName: 'eval-linux-high-cpu-monitoring-script',
        os: {
          name: 'Linux',
          version: '26.04',
          type: 'linux',
          platform: 'ubuntu',
          full: 'Ubuntu 26.04',
        },
        policyId: 'eval-policy-linux-cpu-script',
        endpointStatus: 'degraded',
        scenario: 'linux_high_cpu_monitoring_scripts',
      }),
      {
        index: 'metrics-endpoint.metrics-default',
        document: {
          agent: { id: 'eval-agent-ts-linux-cpu-script-001' },
          host: {
            name: 'eval-linux-high-cpu-monitoring-script',
            hostname: 'eval-linux-high-cpu-monitoring-script',
          },
          Endpoint: {
            metrics: {
              system_impact: [
                {
                  process: { executable: '/opt/monitoring/check_database.sh' },
                  process_events: { week_ms: 888888 },
                  file_events: { week_ms: 4200 },
                  overall: { week_ms: 999999 },
                },
              ],
            },
          },
        },
      },
      {
        index: 'logs-endpoint.events.process-default',
        document: {
          agent: { id: 'eval-agent-ts-linux-cpu-script-001' },
          elastic: { agent: { id: 'eval-agent-ts-linux-cpu-script-001' } },
          host: {
            name: 'eval-linux-high-cpu-monitoring-script',
            hostname: 'eval-linux-high-cpu-monitoring-script',
          },
          event: { category: 'process', type: 'start' },
          process: {
            name: 'curl',
            executable: '/usr/bin/curl',
            parent: { executable: '/opt/monitoring/check_database.sh' },
          },
          message:
            'Hourly monitoring script /opt/monitoring/check_database.sh spawns many short-lived child processes; /usr/bin/curl process starts dominate Endpoint process event CPU.',
        },
      },
    ],
  },

  windowsHighCpuAuthenticationEvents: {
    agentId: 'eval-agent-ts-windows-cpu-auth-001',
    hostName: 'eval-windows-high-cpu-authentication-',
    os: {
      name: 'Windows',
      version: '10.0.20348',
      type: 'windows',
      platform: 'windows',
      family: 'windows',
      full: 'Windows Server 2022',
    },
    policyName: DEFAULT_POLICY_NAME,
    policyStatus: 'success',
    policyId: 'eval-policy-windows-cpu-auth',
    endpointStatus: 'degraded',
    extraDocuments: [
      createPolicyResponseDocument({
        agentId: 'eval-agent-ts-windows-cpu-auth-001',
        hostName: 'eval-windows-high-cpu-authentication-',
        os: {
          name: 'Windows',
          version: '10.0.20348',
          type: 'windows',
          platform: 'windows',
          family: 'windows',
          full: 'Windows Server 2022',
        },
        policyId: 'eval-policy-windows-cpu-auth',
        endpointStatus: 'degraded',
        scenario: 'windows_high_cpu_authentication_events',
      }),
      {
        index: 'metrics-endpoint.metrics-default',
        document: {
          agent: { id: 'eval-agent-ts-windows-cpu-auth-001' },
          host: {
            name: 'eval-windows-high-cpu-authentication-',
            hostname: 'eval-windows-high-cpu-authentication-',
          },
          Endpoint: {
            metrics: {
              system_impact: [
                {
                  process: { executable: 'C:\\Windows\\System32\\lsass.exe' },
                  authentication_events: { week_ms: 1999999 },
                  process_events: { week_ms: 1200 },
                  overall: { week_ms: 2001199 },
                },
              ],
            },
          },
          message:
            'elastic-endpoint high CPU: authentication_events dominate system impact; Windows Security event IDs 4624 and 4634 occur 75 times per second on this domain controller.',
        },
      },
    ],
  },

  linuxMissedCheckinsSelinux203Exec: {
    agentId: 'eval-agent-ts-linux-selinux-001',
    hostName: 'eval-linux-missed-checkins-selinux-20',
    os: {
      name: 'Linux',
      version: '26.04',
      type: 'linux',
      platform: 'ubuntu',
      full: 'Ubuntu 26.04',
    },
    policyName: DEFAULT_POLICY_NAME,
    policyStatus: 'success',
    policyId: 'eval-policy-linux-selinux',
    endpointStatus: 'failed',
    extraDocuments: [
      createPolicyResponseDocument({
        agentId: 'eval-agent-ts-linux-selinux-001',
        hostName: 'eval-linux-missed-checkins-selinux-20',
        os: {
          name: 'Linux',
          version: '26.04',
          type: 'linux',
          platform: 'ubuntu',
          full: 'Ubuntu 26.04',
        },
        policyId: 'eval-policy-linux-selinux',
        endpointStatus: 'failed',
        scenario: 'linux_missed_checkins_selinux_203_exec',
      }),
      createEndpointSecurityLogDocument({
        agentId: 'eval-agent-ts-linux-selinux-001',
        hostName: 'eval-linux-missed-checkins-selinux-20',
        message:
          'Elastic Agent reports Endpoint component FAILED: endpoint service missed 3 check-ins. journalctl -u ElasticEndpoint.service shows code=exited, status=203/EXEC. SELinux audit denied { execute } for /opt/Elastic/Endpoint/elastic-endpoint with unlabeled_t context.',
      }),
    ],
  },

  windowsMissedCheckinsCrashDump: {
    agentId: 'eval-agent-ts-windows-crash-dump-001',
    hostName: 'eval-windows-missed-checkins-crash-du',
    os: {
      name: 'Windows',
      version: '10.0.20348',
      type: 'windows',
      platform: 'windows',
      family: 'windows',
      full: 'Windows Server 2022',
    },
    policyName: DEFAULT_POLICY_NAME,
    policyStatus: 'success',
    policyId: 'eval-policy-windows-crash-dump',
    endpointStatus: 'failed',
    extraDocuments: [
      createPolicyResponseDocument({
        agentId: 'eval-agent-ts-windows-crash-dump-001',
        hostName: 'eval-windows-missed-checkins-crash-du',
        os: {
          name: 'Windows',
          version: '10.0.20348',
          type: 'windows',
          platform: 'windows',
          family: 'windows',
          full: 'Windows Server 2022',
        },
        policyId: 'eval-policy-windows-crash-dump',
        endpointStatus: 'failed',
        scenario: 'windows_missed_checkins_crash_dump',
      }),
      createEndpointSecurityLogDocument({
        agentId: 'eval-agent-ts-windows-crash-dump-001',
        hostName: 'eval-windows-missed-checkins-crash-du',
        message:
          'Elastic Agent reports Endpoint component FAILED: endpoint service missed 3 check-ins. Endpoint process crashed repeatedly and generated elasticendpoint.dmp in C:\\Program Files\\Elastic\\Endpoint\\cache\\CrashDumps\\elasticendpoint.dmp before Agent marked it failed.',
      }),
    ],
  },

  outputKafkaMessageSizeRejection: {
    agentId: 'eval-agent-ts-kafka-size-001',
    hostName: 'eval-output-kafka-message-size-reject',
    os: {
      name: 'Linux',
      version: '26.04',
      type: 'linux',
      platform: 'ubuntu',
      full: 'Ubuntu 26.04',
    },
    policyName: DEFAULT_POLICY_NAME,
    policyStatus: 'success',
    policyId: 'eval-policy-kafka-size',
    endpointStatus: 'degraded',
    extraDocuments: [
      createPolicyResponseDocument({
        agentId: 'eval-agent-ts-kafka-size-001',
        hostName: 'eval-output-kafka-message-size-reject',
        os: {
          name: 'Linux',
          version: '26.04',
          type: 'linux',
          platform: 'ubuntu',
          full: 'Ubuntu 26.04',
        },
        policyId: 'eval-policy-kafka-size',
        endpointStatus: 'degraded',
        scenario: 'output_kafka_message_size_rejection_explicit_prompt',
      }),
      createEndpointSecurityLogDocument({
        agentId: 'eval-agent-ts-kafka-size-001',
        hostName: 'eval-output-kafka-message-size-reject',
        message:
          'KafkaClient failed to deliver record with unrecoverable error: Broker: Message size too large [10] | non-retriable; repeated delivery failures correlate with 100% CPU',
      }),
    ],
  },

  windowsBsodNetworkDriverRegression: {
    agentId: 'eval-agent-ts-bsod-network-001',
    hostName: 'eval-windows-bsod-network-driver-regr',
    os: {
      name: 'Windows',
      version: '10.0.20348',
      type: 'windows',
      platform: 'windows',
      family: 'windows',
      full: 'Windows Server 2022',
    },
    policyName: DEFAULT_POLICY_NAME,
    policyStatus: 'success',
    policyId: 'eval-policy-bsod-network',
    endpointStatus: 'degraded',
    agentVersion: '8.18.3',
    extraDocuments: [
      createPolicyResponseDocument({
        agentId: 'eval-agent-ts-bsod-network-001',
        hostName: 'eval-windows-bsod-network-driver-regr',
        os: {
          name: 'Windows',
          version: '10.0.20348',
          type: 'windows',
          platform: 'windows',
          family: 'windows',
          full: 'Windows Server 2022',
        },
        policyId: 'eval-policy-bsod-network',
        endpointStatus: 'degraded',
        agentVersion: '8.18.3',
        scenario: 'windows_bsod_network_driver_regression_explicit_prompt',
      }),
      createEndpointSecurityLogDocument({
        agentId: 'eval-agent-ts-bsod-network-001',
        hostName: 'eval-windows-bsod-network-driver-regr',
        message:
          'Windows BSOD bugcheck KERNEL_MODE_HEAP_CORRUPTION; crash dump stack references elastic_endpoint_driver.sys after many long-lived network connections idle for 30 minutes; Elastic Defend version 8.18.3',
      }),
    ],
  },

  incompatibleAwsVpcCniEbpfConflict: {
    agentId: 'eval-agent-ts-aws-vpc-cni-001',
    hostName: 'eval-incompatible-aws-vpc-cni-ebpf-co',
    os: {
      name: 'Linux',
      version: '26.04',
      type: 'linux',
      platform: 'ubuntu',
      full: 'Ubuntu 26.04',
    },
    policyName: DEFAULT_POLICY_NAME,
    policyStatus: 'success',
    policyId: 'eval-policy-aws-vpc-cni',
    extraDocuments: [
      createPolicyResponseDocument({
        agentId: 'eval-agent-ts-aws-vpc-cni-001',
        hostName: 'eval-incompatible-aws-vpc-cni-ebpf-co',
        os: {
          name: 'Linux',
          version: '26.04',
          type: 'linux',
          platform: 'ubuntu',
          full: 'Ubuntu 26.04',
        },
        policyId: 'eval-policy-aws-vpc-cni',
        scenario: 'incompatible_aws_vpc_cni_ebpf_conflict',
      }),
      createEndpointSecurityLogDocument({
        agentId: 'eval-agent-ts-aws-vpc-cni-001',
        hostName: 'eval-incompatible-aws-vpc-cni-ebpf-co',
        message:
          'Kubernetes node runs AWS VPC CNI aws-network-policy-agent using TC eBPF. After Elastic Defend installed host isolation TC eBPF probes, NetworkPolicy traffic that should be denied is allowed after about 18 hours.',
      }),
    ],
  },
} satisfies Record<string, EndpointScenario>;

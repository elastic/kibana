/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import execa from 'execa';
import semver from 'semver';
import { maybeCreateDockerNetwork, verifyDockerInstalled } from '@kbn/es';
import type { EsClient, ScoutLogger } from '@kbn/scout';

const API_VERSION_HEADER = { 'elastic-api-version': '2023-10-31' };
const FLEET_SERVER_CONTAINER = 'scout-fleet-server';
export const AGENT_IMAGE = 'docker.elastic.co/elastic-agent/elastic-agent';
const AGENT_IMAGE_REGISTRY_AUTH_URL = 'https://docker-auth.elastic.co/auth';
// The directory of the agent state in the container: the agent keeps its enrollment when it is reused
const AGENT_STATE_DIR = '/usr/share/elastic-agent/state';
const FLEET_SERVER_TIMEOUT_MS = 3 * 60 * 1000;
const AGENT_ONLINE_TIMEOUT_MS = 3 * 60 * 1000;
export const REAL_FLEET_SETUP_TIMEOUT_MS = 10 * 60 * 1000;

/** Minimal shape of the Scout `kbnClient`. */
interface KbnClientLike {
  request: <T>(options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
  }) => Promise<{ data: T }>;
}

export interface EnrolledAgent {
  agentId: string;
  hostname: string;
  /**
   * Replaces the agent container with one of another image version on the same agent state, as an
   * upgrade or a rollback that keeps the agent id, and waits until the agent checks in with it.
   */
  swapVersion: (version: string) => Promise<void>;
  /** Stops and removes the agent container and its state. */
  stop: () => Promise<void>;
}

export interface RealFleet {
  fleetServerUrl: string;
  /** The version of Fleet Server, and of the agents enrolled without a `version`. */
  agentVersion: string;
  /**
   * Starts an Elastic Agent container enrolled into the agent policy and waits until it is online.
   * With `allowUnhealthy` it also accepts an agent that checked in as degraded or in error, for
   * policies with inputs that cannot run against a real service. `version` is the image tag of the
   * agent, the stack version by default.
   */
  enrollAgent: (
    agentPolicyId: string,
    options?: { allowUnhealthy?: boolean; version?: string }
  ) => Promise<EnrolledAgent>;
  /**
   * The agent version of the newest minor older than the stack version that `range` accepts, see
   * `resolveOlderAgentVersion`. Resolved once per `envVar`, and its image starts to be pulled.
   */
  resolveOlderVersion: (range: string, envVar: string) => Promise<string>;
  /** The minor before the stack version, from the previous major for a `.0` stack. */
  previousMinorVersion: Promise<string>;
  /** The last minor of the previous major. */
  previousMajorVersion: Promise<string>;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const waitFor = async <T>(
  description: string,
  timeoutMs: number,
  check: () => Promise<T | undefined>
): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result !== undefined) {
        return result;
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(3000);
  }
  throw new Error(`Timed out waiting for ${description}${lastError ? `: ${lastError}` : ''}`);
};

const request = async <T>(
  kbnClient: KbnClientLike,
  method: string,
  path: string,
  body?: unknown
): Promise<T> =>
  (await kbnClient.request<T>({ method, path, headers: API_VERSION_HEADER, body })).data;

/** The agent version to run: the stack version, as a snapshot when Kibana is a snapshot build. */
const getAgentVersion = async (kbnClient: KbnClientLike): Promise<string> => {
  if (process.env.FLEET_REAL_AGENT_VERSION) {
    return process.env.FLEET_REAL_AGENT_VERSION;
  }
  const { version } = await request<{
    version: { number: string; build_snapshot: boolean; build_hash: string };
  }>(kbnClient, 'GET', '/api/status');
  // The build hash is a placeholder (`XXXXXXXX...`) when Kibana runs from source
  const isSnapshot = version.build_snapshot || version.build_hash.startsWith('XXXXXXXXXXXXXXX');
  return `${version.number}${isSnapshot ? '-SNAPSHOT' : ''}`;
};

/** The published tags of the agent image, from the registry, which accepts anonymous pulls. */
const listAgentImageTags = async (): Promise<string[]> => {
  const repository = AGENT_IMAGE.replace('docker.elastic.co/', '');
  const tokenResponse = await fetch(
    `${AGENT_IMAGE_REGISTRY_AUTH_URL}?service=token-service&scope=repository:${repository}:pull`
  );
  if (!tokenResponse.ok) {
    throw new Error(`Getting a registry token failed: ${tokenResponse.status}`);
  }
  const { token } = (await tokenResponse.json()) as { token: string };
  const tagsResponse = await fetch(`https://docker.elastic.co/v2/${repository}/tags/list`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!tagsResponse.ok) {
    throw new Error(`Listing the agent image tags failed: ${tagsResponse.status}`);
  }
  return ((await tagsResponse.json()) as { tags: string[] }).tags;
};

/**
 * Resolves the agent image of the newest minor version older than `currentVersion` that `range`
 * accepts, such as `<major>.x` for the previous minor or `<major - 1>.x` for the last minor of the
 * previous major: its newest released patch, or its newest snapshot when no patch is released yet.
 * `envVar` overrides the resolution.
 */
export const resolveOlderAgentVersion = async (
  currentVersion: string,
  range: string,
  envVar: string
): Promise<string> => {
  const override = process.env[envVar];
  if (override) {
    return override;
  }
  const current = semver.coerce(currentVersion)!;
  const tags = await listAgentImageTags().catch((error) => {
    throw new Error(`${error.message}, set ${envVar}`);
  });
  const olderMinors = tags
    // released `x.y.z` and snapshot `x.y.z-SNAPSHOT` images, not the build or architecture ones
    .filter((tag) => /^\d+\.\d+\.\d+(-SNAPSHOT)?$/.test(tag))
    .map((tag) => semver.parse(tag)!)
    .filter(
      (version) =>
        semver.satisfies(version.version, range, { includePrerelease: true }) &&
        (version.major < current.major ||
          (version.major === current.major && version.minor < current.minor))
    )
    .sort(semver.rcompare);
  if (!olderMinors.length) {
    throw new Error(`No agent image older than ${currentVersion} in ${range}, set ${envVar}`);
  }
  const { major, minor } = olderMinors[0];
  const candidates = olderMinors.filter(
    (version) => version.major === major && version.minor === minor
  );
  // a released patch sorts after the snapshot of the same patch, but not after a newer snapshot
  return (candidates.find(({ prerelease }) => prerelease.length === 0) ?? candidates[0]).raw;
};

const removeContainer = async (name: string) => {
  await execa('docker', ['rm', '-f', name]).catch(() => undefined);
};

const removeVolume = async (name: string) => {
  await execa('docker', ['volume', 'rm', '-f', name]).catch(() => undefined);
};

/**
 * Starts Fleet Server in Docker and returns what a test needs to enroll agents.
 * Kibana and ES are advertised on the host IP by the `fleet_real_agent` server config set.
 */
export const startRealFleet = async (
  kbnClient: KbnClientLike,
  esClient: EsClient,
  log: ScoutLogger
): Promise<{ realFleet: RealFleet; stop: () => Promise<void> }> => {
  await verifyDockerInstalled(log as any);
  const agentVersion = await getAgentVersion(kbnClient);

  // Each agent image is pulled once, and the images of the versions the specs use are pulled in
  // parallel while Fleet Server starts, instead of by the first `docker run` of each version.
  const imagePulls = new Map<string, Promise<void>>();
  const pullAgentImage = (version: string): Promise<void> => {
    let pull = imagePulls.get(version);
    if (!pull) {
      pull = execa('docker', ['pull', '--quiet', `${AGENT_IMAGE}:${version}`]).then(
        () => undefined,
        // `docker run` pulls the image again and reports the error
        (error) => log.warning(`[fleet_real_agent] pulling ${version}: ${error}`)
      );
      imagePulls.set(version, pull);
    }
    return pull;
  };
  const olderVersions = new Map<string, Promise<string>>();
  const resolveOlderVersion = (range: string, envVar: string): Promise<string> => {
    let version = olderVersions.get(envVar);
    if (!version) {
      version = resolveOlderAgentVersion(agentVersion, range, envVar);
      // the error is thrown to the spec that awaits the version
      version.then(pullAgentImage, () => undefined);
      olderVersions.set(envVar, version);
    }
    return version;
  };
  const current = semver.coerce(agentVersion)!;
  const stackImagePull = pullAgentImage(agentVersion);
  const previousMinorVersion = resolveOlderVersion(
    `<${current.major}.${current.minor}.0-0`,
    'FLEET_REAL_AGENT_PREVIOUS_MINOR_VERSION'
  );
  const previousMajorVersion = resolveOlderVersion(
    `${current.major - 1}.x`,
    'FLEET_REAL_AGENT_PREVIOUS_MAJOR_VERSION'
  );

  const agentContainers = new Set<string>();
  const agentVolumes = new Set<string>();
  // what is created in the shared Scout stack, removed by `stop`
  let fleetServerPolicyId: string | undefined;
  let serviceTokenName: string | undefined;

  const stop = async () => {
    await Promise.all([...agentContainers].map(removeContainer));
    await Promise.all([...agentVolumes].map(removeVolume));
    await removeContainer(FLEET_SERVER_CONTAINER);

    // Best effort: the Fleet Server agent, its policy (with its integration) and the service token
    // would otherwise stay in the Scout stack, and an offline Fleet Server agent is left behind.
    if (fleetServerPolicyId) {
      await request(kbnClient, 'POST', '/api/fleet/agents/bulk_unenroll', {
        agents: `policy_base_id:"${fleetServerPolicyId}"`,
        force: true,
        revoke: true,
      }).catch((error) => log.warning(`[fleet_real_agent] unenrolling Fleet Server: ${error}`));
      await request(kbnClient, 'POST', '/api/fleet/agent_policies/delete', {
        agentPolicyId: fleetServerPolicyId,
        force: true,
      }).catch((error) =>
        log.warning(`[fleet_real_agent] deleting the Fleet Server policy: ${error}`)
      );
    }
    if (serviceTokenName) {
      await esClient.security
        .deleteServiceToken({
          namespace: 'elastic',
          service: 'fleet-server',
          name: serviceTokenName,
        })
        .catch((error) => log.warning(`[fleet_real_agent] deleting the service token: ${error}`));
    }
  };

  try {
    await request(kbnClient, 'POST', '/api/fleet/setup');

    const { items: fleetServerHosts } = await request<{ items: Array<{ host_urls: string[] }> }>(
      kbnClient,
      'GET',
      '/api/fleet/fleet_server_hosts'
    );
    const fleetServerUrl = fleetServerHosts[0].host_urls[0];
    const { items: outputs } = await request<{ items: Array<{ type: string; hosts?: string[] }> }>(
      kbnClient,
      'GET',
      '/api/fleet/outputs'
    );
    const esUrl = new URL(outputs.find((output) => output.type === 'elasticsearch')!.hosts![0]);
    // inside the container, ES is reachable through the host
    esUrl.hostname = 'host.docker.internal';

    log.info(`[fleet_real_agent] creating the Fleet Server policy`);
    const { item: fleetServerPolicy } = await request<{ item: { id: string } }>(
      kbnClient,
      'POST',
      '/api/fleet/agent_policies',
      {
        name: `scout-fleet-server-${Date.now()}`,
        namespace: 'default',
        monitoring_enabled: [],
        has_fleet_server: true,
      }
    );
    fleetServerPolicyId = fleetServerPolicy.id;
    const { item: fleetServerPackage } = await request<{
      item: { title: string; version: string };
    }>(kbnClient, 'GET', '/api/fleet/epm/packages/fleet_server');
    await request(kbnClient, 'POST', '/api/fleet/package_policies', {
      name: `scout-fleet-server-integration-${Date.now()}`,
      namespace: 'default',
      policy_ids: [fleetServerPolicy.id],
      enabled: true,
      inputs: [
        {
          type: 'fleet-server',
          policy_template: 'fleet_server',
          enabled: true,
          streams: [],
          vars: {
            max_agents: { type: 'integer' },
            max_connections: { type: 'integer' },
            custom: { value: '', type: 'yaml' },
          },
        },
      ],
      package: {
        name: 'fleet_server',
        title: fleetServerPackage.title,
        version: fleetServerPackage.version,
      },
    });
    const serviceToken = await request<{ name: string; value: string }>(
      kbnClient,
      'POST',
      '/api/fleet/service_tokens',
      {}
    );
    serviceTokenName = serviceToken.name;

    log.info(`[fleet_real_agent] starting Fleet Server ${agentVersion} at ${fleetServerUrl}`);
    await maybeCreateDockerNetwork(log as any);
    await removeContainer(FLEET_SERVER_CONTAINER);
    await stackImagePull;
    await execa('docker', [
      'run',
      '--restart',
      'no',
      '--net',
      'elastic',
      '--add-host',
      'host.docker.internal:host-gateway',
      '--rm',
      '--detach',
      '--name',
      FLEET_SERVER_CONTAINER,
      '--hostname',
      FLEET_SERVER_CONTAINER,
      '--env',
      'FLEET_SERVER_ENABLE=1',
      '--env',
      `FLEET_SERVER_ELASTICSEARCH_HOST=${esUrl.toString()}`,
      '--env',
      `FLEET_SERVER_SERVICE_TOKEN=${serviceToken.value}`,
      '--env',
      `FLEET_SERVER_POLICY=${fleetServerPolicy.id}`,
      '--publish',
      `${new URL(fleetServerUrl).port}:8220`,
      `${AGENT_IMAGE}:${agentVersion}`,
    ]);
    // Fleet Server uses a self signed certificate: its health is read from Kibana, where its own
    // agent shows up as online, instead of calling it without certificate validation.
    await waitFor('Fleet Server to be online', FLEET_SERVER_TIMEOUT_MS, async () => {
      const { items } = await request<{ items: Array<{ status: string }> }>(
        kbnClient,
        'GET',
        `/api/fleet/agents?kuery=${encodeURIComponent(`policy_base_id:"${fleetServerPolicy.id}"`)}`
      );
      return items.some((agent) => agent.status === 'online') ? true : undefined;
    });

    const enrollAgent = async (
      agentPolicyId: string,
      options: { allowUnhealthy?: boolean; version?: string } = {}
    ): Promise<EnrolledAgent> => {
      const acceptedStatuses = options.allowUnhealthy
        ? ['online', 'degraded', 'error']
        : ['online'];
      const enrollmentKey = await waitFor('the enrollment key', 60_000, async () => {
        const { items } = await request<{ items: Array<{ api_key: string }> }>(
          kbnClient,
          'GET',
          `/api/fleet/enrollment_api_keys?kuery=${encodeURIComponent(
            `policy_id:"${agentPolicyId}"`
          )}`
        );
        return items[0]?.api_key;
      });

      const hostname = `scout-agent-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 6)}`;
      const stateVolume = `${hostname}-state`;
      agentContainers.add(hostname);
      agentVolumes.add(stateVolume);

      const runAgent = async (version: string) => {
        await pullAgentImage(version);
        await removeContainer(hostname);
        await execa('docker', [
          'run',
          '--net',
          'elastic',
          '--add-host',
          'host.docker.internal:host-gateway',
          '--rm',
          '--detach',
          '--name',
          hostname,
          '--hostname',
          hostname,
          '--volume',
          `${stateVolume}:${AGENT_STATE_DIR}`,
          '--env',
          'FLEET_ENROLL=1',
          '--env',
          `FLEET_URL=${fleetServerUrl}`,
          '--env',
          `FLEET_ENROLLMENT_TOKEN=${enrollmentKey}`,
          '--env',
          'FLEET_INSECURE=true',
          `${AGENT_IMAGE}:${version}`,
        ]);
      };

      /** Waits until the agent of the container checks in with the version, and returns its id. */
      const waitForAgent = (version: string) =>
        waitFor(`${hostname} to be online with ${version}`, AGENT_ONLINE_TIMEOUT_MS, async () => {
          const { items } = await request<{
            items: Array<{ id: string; status: string; agent?: { version: string } }>;
          }>(
            kbnClient,
            'GET',
            `/api/fleet/agents?kuery=${encodeURIComponent(
              `local_metadata.host.hostname:"${hostname}"`
            )}`
          );
          // a snapshot agent reports its version without `-SNAPSHOT`
          const agent = items.find(
            (item) => item.agent?.version === semver.coerce(version)?.version
          );
          return agent && acceptedStatuses.includes(agent.status) ? agent.id : undefined;
        });

      const version = options.version ?? agentVersion;
      log.info(`[fleet_real_agent] enrolling ${hostname} (${version}) into ${agentPolicyId}`);
      await runAgent(version);
      const agentId = await waitForAgent(version);

      return {
        agentId,
        hostname,
        swapVersion: async (newVersion: string) => {
          log.info(`[fleet_real_agent] swapping ${hostname} to ${newVersion}`);
          await runAgent(newVersion);
          const swappedAgentId = await waitForAgent(newVersion);
          if (swappedAgentId !== agentId) {
            throw new Error(
              `${hostname} enrolled again as ${swappedAgentId} instead of ${agentId}`
            );
          }
        },
        stop: async () => {
          agentContainers.delete(hostname);
          agentVolumes.delete(stateVolume);
          await removeContainer(hostname);
          await removeVolume(stateVolume);
        },
      };
    };

    return {
      realFleet: {
        fleetServerUrl,
        agentVersion,
        enrollAgent,
        resolveOlderVersion,
        previousMinorVersion,
        previousMajorVersion,
      },
      stop,
    };
  } catch (error) {
    // do not leave the containers running and the port taken when the setup fails
    await stop();
    throw error;
  }
};

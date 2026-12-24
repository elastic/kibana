/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as sleep } from 'timers/promises';
import { createFailError } from '@kbn/dev-cli-errors';
import { NAMESPACES, UNIT_ID, projectNamespace } from '../../config/constants';
import type { KubeObject } from '../kubernetes/kubectl';
import { INDEX_DEPLOYMENT_NAME } from './index_collector';
import { INGEST_DEPLOYMENT_NAME, createIngestPortForward } from './ingest_collector';
import type { CheckResult, PlatformComponent, PlatformContext } from './types';

interface KafkaClient {
  /** The Deployment's name; its pods are named after it. */
  name: string;
  namespace: string;
}

/** Every collector that talks to Kafka: the platform's two and the unit's own. */
const getAllClients = ({ targetId }: PlatformContext): KafkaClient[] => [
  { name: INGEST_DEPLOYMENT_NAME, namespace: NAMESPACES.ingestCollector },
  { name: INDEX_DEPLOYMENT_NAME, namespace: NAMESPACES.indexCollector },
  { name: `streams-${UNIT_ID}`, namespace: projectNamespace(targetId) },
];

const restart = async (
  context: PlatformContext,
  clients: readonly KafkaClient[]
): Promise<void> => {
  const { kubectl } = context;
  let ingestRestarted = false;
  for (const { name, namespace } of clients) {
    if (await kubectl.get({ kind: 'deployment', name, namespace })) {
      await kubectl.restart(name, namespace);
      ingestRestarted ||= name === INGEST_DEPLOYMENT_NAME;
    }
  }

  // The forward was bound to the pod that just went away.
  if (ingestRestarted) {
    await createIngestPortForward(context).restart();
  }
};

/**
 * Stops the ingest collector for the time a unit is deleted, and returns how to start it again.
 *
 * Deleting a StreamUnit makes the controller delete the unit's Kafka topics. The ingest
 * collector's producer keeps asking the broker about the topics it has written to, and the
 * broker creates a topic that is asked for, so a running ingest collector brings the topics
 * straight back. The next unit then inherits topics the controller did not create, which
 * its collector cannot read (UNKNOWN_TOPIC_ID) while the sources keep accepting data. On
 * ECP a project id is never reused, so no unit is ever handed such leftovers; locally the
 * one project is reset over and over.
 */
export const stopIngestCollector = async (
  context: PlatformContext
): Promise<() => Promise<void>> => {
  const { kubectl } = context;
  const namespace = NAMESPACES.ingestCollector;
  const deployment = await kubectl.get({
    kind: 'deployment',
    name: INGEST_DEPLOYMENT_NAME,
    namespace,
  });
  if (!deployment) {
    return async () => {};
  }
  const replicas = Math.max(Number(deployment.spec?.replicas ?? 1), 1);
  await kubectl.scale(INGEST_DEPLOYMENT_NAME, namespace, 0);
  return async () => {
    await kubectl.scale(INGEST_DEPLOYMENT_NAME, namespace, replicas);
    // The forward was bound to the pod that went away.
    await createIngestPortForward(context).restart();
  };
};

/** When the containers of a pod last started: the latest of them, in milliseconds. */
const getContainersStartedAt = ({ status }: KubeObject): number | undefined => {
  const statuses = (status?.containerStatuses ?? []) as Array<{
    state?: { running?: { startedAt?: string } };
  }>;
  const times = statuses
    .map(({ state }) => Date.parse(state?.running?.startedAt ?? ''))
    .filter((time) => !Number.isNaN(time));
  return times.length > 0 ? Math.max(...times) : undefined;
};

/**
 * The clients whose pods started before the broker did. WarpStream runs in memory here, so
 * when its pod restarts (it is the first to go when the machine runs short of memory) every
 * topic comes back empty under a new ID, and a client that was already connected fails
 * every request with UNKNOWN_TOPIC_ID while looking perfectly healthy to Kubernetes.
 */
export const findOutdatedKafkaClients = <T extends { name: string }>(
  clients: readonly T[],
  brokerPods: readonly KubeObject[],
  podsOf: (client: T) => readonly KubeObject[]
): T[] => {
  const brokerStartedAt = Math.max(
    ...brokerPods.map(getContainersStartedAt).filter((time) => time !== undefined)
  );
  if (!Number.isFinite(brokerStartedAt)) {
    return [];
  }
  return clients.filter((client) =>
    podsOf(client)
      // A pod on its way out after a restart still reports its old start time for a moment.
      .filter(
        ({ metadata }) =>
          metadata.name.startsWith(`${client.name}-`) && metadata.deletionTimestamp === undefined
      )
      .some((pod) => (getContainersStartedAt(pod) ?? Infinity) < brokerStartedAt)
  );
};

/**
 * Keeps the collectors in step with the Kafka broker: `setup` restarts the ones that were
 * connected to a broker that has since restarted and lost its topics.
 */
export const createKafkaClientFreshness = (context: PlatformContext): PlatformComponent => {
  const { kubectl, log } = context;
  const label = 'Collectors connected to the running Kafka broker';

  const findOutdated = async (): Promise<KafkaClient[]> => {
    const clients = getAllClients(context);
    const brokerPods = await kubectl.list('pods', { namespace: NAMESPACES.warpstream });
    const podsByNamespace = new Map(
      await Promise.all(
        [...new Set(clients.map(({ namespace }) => namespace))].map(
          async (namespace) => [namespace, await kubectl.list('pods', { namespace })] as const
        )
      )
    );
    return findOutdatedKafkaClients(
      clients,
      brokerPods,
      ({ namespace }) => podsByNamespace.get(namespace) ?? []
    );
  };

  return {
    name: 'Kafka clients',
    ensure: async () => {
      const outdated = await findOutdated();
      if (outdated.length > 0) {
        log.info(
          `WarpStream restarted and lost its topics; restarting ${outdated
            .map(({ name }) => name)
            .join(', ')}…`
        );
        await restart(context, outdated);
        await assertUnitTopicsReadable(context, { settleMs: RESTART_SETTLE_MS });
      }
    },
    check: async (): Promise<CheckResult> => {
      const outdated = await findOutdated();
      return outdated.length === 0
        ? { state: 'ok', label }
        : {
            state: 'missing',
            label,
            detail: `WarpStream restarted after ${outdated
              .map(({ name }) => name)
              .join(', ')} connected, so every write fails with UNKNOWN_TOPIC_ID`,
            fix: 'node x-pack/scripts/streams_dev setup',
          };
    },
  };
};

const UNREADABLE_TOPIC_ERROR = 'UNKNOWN_TOPIC_ID';
const UNREADABLE_WINDOW_MS = 120_000;
const STILL_FAILING_MS = 30_000;
const PERSISTENT_AFTER_MS = 30_000;
const COLLECTOR_LOG_TAIL = 400;

/**
 * The topics a collector's log shows it stuck failing to read: it failed again in the last
 * half minute and has been failing for at least that long. A collector that has just
 * reconnected to a restarted broker fails for a few seconds and then recovers, which is not
 * reported.
 */
export const findUnreadableTopics = (collectorLog: string, nowMs: number): string[] => {
  const failuresByTopic = new Map<string, number[]>();
  for (const line of collectorLog.split('\n')) {
    if (!line.includes(UNREADABLE_TOPIC_ERROR)) {
      continue;
    }
    const failedAt = Date.parse(/"@timestamp":"([^"]+)"/.exec(line)?.[1] ?? '');
    const topic = /"topic":"([^"]+)"/.exec(line)?.[1];
    if (topic !== undefined && nowMs - failedAt < UNREADABLE_WINDOW_MS) {
      failuresByTopic.set(topic, [...(failuresByTopic.get(topic) ?? []), failedAt]);
    }
  }
  return [...failuresByTopic]
    .filter(([, failures]) => {
      const first = Math.min(...failures);
      const last = Math.max(...failures);
      return nowMs - last < STILL_FAILING_MS && last - first >= PERSISTENT_AFTER_MS;
    })
    .map(([topic]) => topic)
    .sort();
};

/**
 * Whether the unit's collector can read its topics, for the status report. The in-memory
 * broker now and then ends up with a topic it lists but cannot serve by ID; the sources
 * keep accepting data for it and nothing reaches Elasticsearch until the topic is recreated.
 */
export const checkUnitTopics = async ({
  targetId,
  kubectl,
}: PlatformContext): Promise<CheckResult | undefined> => {
  const name = `streams-${UNIT_ID}`;
  const namespace = projectNamespace(targetId);
  if (!(await kubectl.get({ kind: 'deployment', name, namespace }))) {
    return undefined;
  }
  const label = 'Unit collector reading its Kafka topics';
  const unreadable = findUnreadableTopics(
    await kubectl.logs(name, namespace, COLLECTOR_LOG_TAIL),
    Date.now()
  );
  return unreadable.length === 0
    ? { state: 'ok', label }
    : {
        state: 'missing',
        label,
        detail: `the broker cannot serve ${unreadable.join(
          ', '
        )} (${UNREADABLE_TOPIC_ERROR}), so what is sent there never reaches Elasticsearch`,
        fix: 'node x-pack/scripts/streams_dev reset, then publish again',
      };
};

// Long enough for a restarted collector's failures to count as persistent.
const RESTART_SETTLE_MS = 60_000;
const SETTLE_POLL_MS = 4000;

/**
 * Fails when the unit's collector cannot read its topics, so that nothing is sent where it
 * would be accepted and then lost. A collector that has just started needs `settleMs` to
 * run into the error.
 */
export const assertUnitTopicsReadable = async (
  context: PlatformContext,
  { settleMs = 0 }: { settleMs?: number } = {}
): Promise<void> => {
  for (let waitedMs = 0; ; waitedMs += SETTLE_POLL_MS) {
    const result = await checkUnitTopics(context);
    if (result?.state === 'missing') {
      throw createFailError(`${result.label}: ${result.detail}.\nRun: ${result.fix}`);
    }
    if (waitedMs >= settleMs) {
      return;
    }
    await sleep(SETTLE_POLL_MS);
  }
};

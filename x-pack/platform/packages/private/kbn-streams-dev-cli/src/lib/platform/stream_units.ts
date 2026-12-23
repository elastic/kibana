/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as sleep } from 'timers/promises';
import { createFailError } from '@kbn/dev-cli-errors';
import { SOURCES_ANNOTATION, UNIT_ID, projectNamespace } from '../../config/constants';
import type { KubeObject } from '../kubernetes/kubectl';
import type { CheckResult, PlatformComponent, PlatformContext } from './types';

const READY_POLL_MS = 2000;
const READY_ATTEMPTS = 90;
const GONE_ATTEMPTS = 45;
const UNIT_POD_SELECTOR = `app.kubernetes.io/instance=${UNIT_ID}`;

interface Condition {
  type: string;
  status: string;
  reason?: string;
  message?: string;
}

const isUnregistered = (unit: KubeObject): boolean =>
  unit.metadata.annotations?.[SOURCES_ANNOTATION] === undefined;

const readConditions = (unit: KubeObject): Condition[] =>
  (unit.status?.conditions as Condition[] | undefined) ?? [];

/**
 * Removes StreamUnits that did not come from the distributor.
 *
 * The distributor stamps the sources of every unit it writes onto the StreamUnit, and its
 * source registry refuses to answer for a project (503) while any unit there lacks that
 * annotation. The ingest collector then rejects every request for the project. The only
 * units without it are hand-applied ones, such as the sample the controller's Tilt setup
 * creates, and they cannot exist in a real project namespace.
 */
export const createStreamUnitHygiene = (context: PlatformContext): PlatformComponent => {
  const { targetId, kubectl, log } = context;
  const namespace = projectNamespace(targetId);

  const listUnregistered = async (): Promise<string[]> =>
    (await kubectl.list('streamunit', { namespace }))
      .filter(isUnregistered)
      .map(({ metadata }) => metadata.name);

  return {
    name: 'stream units',

    async ensure() {
      for (const name of await listUnregistered()) {
        log.warning(
          `Deleting StreamUnit ${namespace}/${name}: it was not written by the distributor, ` +
            `and blocks the source registry for the whole project.`
        );
        await kubectl.delete({ kind: 'streamunit', name, namespace });
      }
    },

    async check(): Promise<CheckResult> {
      const label = 'Source registry can answer for the project';
      const unregistered = await listUnregistered();
      if (unregistered.length > 0) {
        return {
          state: 'warning',
          label,
          detail: `${unregistered.join(', ')} not written by the distributor: every ingest request gets 503`,
          fix: 'run `setup`',
        };
      }
      return { state: 'ok', label };
    },
  };
};

/**
 * Waits until the controller has rolled out the unit that was just published: it observed
 * the new content hash and its collector reports Ready.
 */
export const waitForUnitReady = async ({
  targetId,
  kubectl,
  log,
}: PlatformContext): Promise<void> => {
  const ref = { kind: 'streamunit', name: UNIT_ID, namespace: projectNamespace(targetId) };
  let lastReason = 'the StreamUnit does not exist yet';

  for (let attempt = 0; attempt < READY_ATTEMPTS; attempt++) {
    const unit = await kubectl.get(ref);
    if (unit) {
      const ready = readConditions(unit).find(({ type }) => type === 'Ready');
      const observedLatest = unit.status?.observedHash === unit.spec?.contentHash;
      if (observedLatest && ready?.status === 'True') {
        return;
      }
      const reason = ready?.reason
        ? `${ready.reason}${ready.message ? `: ${ready.message}` : ''}`
        : 'not reconciled yet';
      if (reason !== lastReason) {
        log.debug(`StreamUnit ${ref.name}: ${reason}`);
        lastReason = reason;
      }
    }
    await sleep(READY_POLL_MS);
  }

  throw createFailError(
    `The unit's collector did not become ready (${lastReason}).\n` +
      `  kubectl --context ${kubectl.context} -n ${ref.namespace} describe streamunit ${ref.name}`
  );
};

export interface UnitCollectorDeployment {
  name: string;
  namespace: string;
  replicas: number;
}

/** The Deployment of the published unit's collector, or `undefined` before the controller made it. */
export const findUnitCollectorDeployment = async ({
  targetId,
  kubectl,
}: PlatformContext): Promise<UnitCollectorDeployment | undefined> => {
  const namespace = projectNamespace(targetId);
  const [deployment] = await kubectl.list('deployment', {
    namespace,
    selector: UNIT_POD_SELECTOR,
  });
  if (!deployment) {
    return undefined;
  }
  const { replicas } = (deployment.spec ?? {}) as { replicas?: number };
  return { name: deployment.metadata.name, namespace, replicas: replicas ?? 1 };
};

/**
 * Waits until the controller has torn the unit's collector down after its StreamUnit was
 * deleted. A collector exports its last statistics as it stops, so only then is the unit
 * done writing. Gives up quietly: a collector that lingers is not worth failing a reset.
 */
export const waitForUnitCollectorGone = async ({
  targetId,
  kubectl,
}: PlatformContext): Promise<void> => {
  const namespace = projectNamespace(targetId);
  for (let attempt = 0; attempt < GONE_ATTEMPTS; attempt++) {
    // Other units, such as the sample the controller's Tilt setup applies, keep their pods.
    const pods = await kubectl.list('pods', { namespace, selector: UNIT_POD_SELECTOR });
    if (pods.length === 0) {
      return;
    }
    await sleep(READY_POLL_MS);
  }
};

/** Status of the published unit's StreamUnit, for the status report. */
export const checkUnitDeployment = async ({
  targetId,
  kubectl,
}: PlatformContext): Promise<CheckResult> => {
  const namespace = projectNamespace(targetId);
  const label = `Unit "${UNIT_ID}" deployed by the controller`;
  const unit = await kubectl.get({ kind: 'streamunit', name: UNIT_ID, namespace });
  if (!unit) {
    return { state: 'missing', label, fix: 'run `publish` (or save the map in Kibana)' };
  }
  const ready = readConditions(unit).find(({ type }) => type === 'Ready');
  if (ready?.status !== 'True') {
    return {
      state: 'warning',
      label,
      detail: `${ready?.reason ?? 'not reconciled'}${ready?.message ? `: ${ready.message}` : ''}`,
    };
  }
  return {
    state: 'ok',
    label,
    detail: `sources ${unit.metadata.annotations?.[SOURCES_ANNOTATION] || '(none)'}, collector streams-${UNIT_ID} in ${namespace}`,
  };
};

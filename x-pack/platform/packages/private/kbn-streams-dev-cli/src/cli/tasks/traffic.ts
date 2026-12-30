/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFailError } from '@kbn/dev-cli-errors';
import type { CleanupTask } from '@kbn/dev-cli-runner';
import { getManagedOtlpUrl } from '../../config/settings';
import type { DevEnvironment } from '../../lib/environment';
import { getPlatformContext } from '../../lib/environment';
import { assertUnitTopicsReadable, createIngestPortForward } from '../../lib/platform';
import type { Signal, TrafficSource, TrafficTarget } from '../../lib/traffic';
import {
  SIGNAL_ITEMS,
  SOURCE_TYPE_TRAITS,
  TrafficStats,
  getSourceApiKey,
  getSourceEndpoint,
  listTrafficSources,
  parseSourceEndpoint,
  runTraffic,
  waitForSource,
} from '../../lib/traffic';
import type { TrafficFlags } from '../traffic_flags';

/** Narrows sources to the requested signals; a source left with none is not sent to. */
const restrictSignals = (sources: TrafficSource[], requested: Signal[]): TrafficSource[] => {
  if (requested.length === 0) {
    return sources;
  }
  const restricted = sources
    .map((source) => ({
      ...source,
      signals: source.signals.filter((signal) => requested.includes(signal)),
    }))
    .filter(({ signals }) => signals.length > 0);
  if (restricted.length === 0) {
    throw createFailError(
      `No source receives ${requested.join(' or ')}. Sources: ${sources
        .map(({ id, signals }) => `${id} (${signals.join(', ')})`)
        .join(', ')}`
    );
  }
  return restricted;
};

/**
 * The sources of the published unit to send to: all of them, or the requested ones.
 * Kibana mints a key for any source id, so an id the unit does not have is refused here
 * rather than by the ingest collector, which can only answer "not permitted".
 */
const selectPublishedSources = async (
  { kibana }: DevEnvironment,
  requested: string[]
): Promise<TrafficSource[]> => {
  const published = await kibana.getUnit();
  const sources = published ? listTrafficSources(published.unit) : [];
  if (sources.length === 0) {
    throw createFailError(
      'No unit with an OTLP, bulk or Prometheus remote write source is published. Run `publish`, or add a source in the map and save.'
    );
  }

  const ids = sources.map(({ id }) => id);
  const unknown = requested.filter((id) => !ids.includes(id));
  if (unknown.length > 0) {
    throw createFailError(
      `The published unit has no source ${unknown.join(', ')} to send to. It has: ${ids.join(', ')}`
    );
  }
  // Published order, whatever order the flags came in: it decides which source gets the
  // entry service's telemetry.
  return requested.length > 0 ? sources.filter(({ id }) => requested.includes(id)) : sources;
};

/**
 * Works out where to send and with which keys. With an endpoint and key from the UI those
 * are used as given; otherwise Kibana mints a key per source, as the source flyout does.
 */
const resolveTargets = async (
  environment: DevEnvironment,
  { endpoint: endpointFlag, apiKey, sources: requested, signals }: TrafficFlags
): Promise<TrafficTarget[]> => {
  if (endpointFlag && apiKey) {
    const { endpoint, signal } = parseSourceEndpoint(endpointFlag);
    const { sourceId: id, type } = endpoint;
    // One signal's URL sends that signal; a base URL sends all the type carries.
    const carried = signal ? [signal] : [...SOURCE_TYPE_TRAITS[type].signals];
    const [source] = restrictSignals([{ id, type, signals: carried }], signals);
    return [{ source, endpoint, apiKey }];
  }

  const { settings, kibana, state } = environment;
  const sources = restrictSignals(await selectPublishedSources(environment, requested), signals);
  return Promise.all(
    sources.map(async (source) => ({
      source,
      endpoint: getSourceEndpoint(getManagedOtlpUrl(settings), source),
      apiKey: await getSourceApiKey(source, { kibana, state }),
      renewApiKey: () => getSourceApiKey(source, { kibana, state }, { renew: true }),
    }))
  );
};

/** Sends the scenario's telemetry to the managed sources until stopped, then summarises. */
export const runTrafficTask = async (
  environment: DevEnvironment,
  flags: TrafficFlags,
  addCleanupTask: (task: CleanupTask) => void,
  /** Aborting ends the run after the request in flight, as the duration does. */
  stopSignal?: AbortSignal
): Promise<void> => {
  const { log } = environment;
  const context = getPlatformContext(environment);

  // The forward dies with the ingest pod it is bound to, so revive it rather than fail.
  const portForward = createIngestPortForward(context);
  if (!flags.endpoint && !(await portForward.isRunning())) {
    log.info('Restarting the port-forward to the ingest collector…');
    await portForward.restart();
  }

  if (!flags.endpoint) {
    await assertUnitTopicsReadable(context);
  }

  const targets = await resolveTargets(environment, flags);
  const projectId = flags.projectId ?? context.targetId;
  await Promise.all(
    targets.map(({ source, endpoint, apiKey }) =>
      waitForSource({ endpoint, signal: source.signals[0], apiKey, projectId })
    )
  );
  const stats = new TrafficStats();

  // Ctrl-C ends the process from the runner's exit hook, so the summary is printed from a
  // cleanup task, which also runs on a normal finish.
  addCleanupTask(() => {
    log.write('');
    log.info('Sent:');
    stats.format().forEach((line) => log.info(`  ${line}`));
  });

  const { scenario, fields, requestsPerInterval, intervalMs, once, durationMs } = flags;
  const subject = scenario
    ? `"${scenario.id}" (${requestsPerInterval} requests`
    : `the custom service of the fields file (${requestsPerInterval} events`;
  log.info(
    `Simulating ${subject} every ${intervalMs / 1000}s)` +
      (once ? ', once' : durationMs ? ` for ${durationMs / 1000}s` : ' until Ctrl-C')
  );
  if (fields) {
    const cases = fields.cases.map(({ name, weight }) => `${name} (${weight})`).join(', ');
    log.info(
      `  custom fields: ${fields.fields.map(({ name }) => name).join(', ') || 'none'}` +
        (cases ? `; cases: ${cases}` : '')
    );
  }
  for (const { source } of targets) {
    const sent = source.signals.map((signal) => SIGNAL_ITEMS[signal]).join(', ');
    log.info(`  ${source.id} (${source.type}): ${sent}`);
  }
  log.info(
    // Only a scenario has services that can fail; a fields file says what its events are.
    `  ${scenario ? `application errors ${flags.errorRate}, ` : ''}failure store ${
      flags.failureStoreRate
    }, rejected ${flags.rejectedRate}, seed ${flags.seed}`
  );

  await runTraffic({
    targets,
    projectId,
    scenario,
    fields,
    requestsPerInterval,
    intervalMs,
    errorRate: flags.errorRate,
    failureStoreRate: flags.failureStoreRate,
    rejectedRate: flags.rejectedRate,
    batchSize: flags.batchSize,
    seed: flags.seed,
    once,
    durationMs,
    signal: stopSignal,
    // The forward dies whenever the ingest pod is replaced, which `setup` and `reset` do.
    reconnect: flags.endpoint ? undefined : () => portForward.restart(),
    stats,
    log,
  });

  if (stats.unansweredItems > 0 && stats.acceptedItems > 0) {
    log.warning('Some requests got no answer from the ingest collector. Run `status` to see why.');
  }
  if (stats.acceptedItems === 0) {
    throw createFailError('The ingest collector accepted nothing. Run `status` to see why.');
  }
  // A collector that started just before the run only now shows whether it can read.
  if (!flags.endpoint) {
    await assertUnitTopicsReadable(context);
  }
};

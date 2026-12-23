/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as sleep } from 'timers/promises';
import { getUnitDestinationWritePatterns } from '@kbn/streams-schema';
import { STREAMS_METRICS_DATA_STREAM, UNIT_ID, projectNamespace } from '../../config/constants';
import type { DevEnvironment } from '../../lib/environment';
import { getPlatformContext } from '../../lib/environment';
import { KibanaRequestError } from '../../lib/clients/kibana_request_error';
import {
  createPlatformComponents,
  resolveCollectorImage,
  stopIngestCollector,
  waitForUnitCollectorGone,
} from '../../lib/platform';
import { clearSourceKeyCache } from '../../lib/traffic';

export interface ResetOptions {
  /** Also remove what `setup` added to the cluster and to the controller's values. */
  platform: boolean;
}

/** The data streams the published unit's local destinations write to. */
const listUnitDataStreams = async ({
  kibana,
  elasticsearch,
}: DevEnvironment): Promise<string[]> => {
  const published = await kibana.getUnit().catch(() => undefined);
  const patterns = (published?.unit.destinations ?? [])
    .filter(({ type }) => type === 'elasticsearch')
    .flatMap((destination) => getUnitDestinationWritePatterns(destination));
  const names = await Promise.all(
    patterns.map((pattern) => elasticsearch.listDataStreams(pattern))
  );
  return [...new Set(names.flat())];
};

const SETTLE_POLL_MS = 4000;
const SETTLE_ATTEMPTS = 15;
const SETTLED_AFTER_UNCHANGED_POLLS = 3;

/** Waits until a data stream has stopped receiving documents, or a minute at most. */
const waitForCountToSettle = async (
  elasticsearch: DevEnvironment['elasticsearch'],
  dataStream: string
): Promise<void> => {
  let lastCount = await elasticsearch.count(dataStream);
  let unchangedPolls = 0;
  for (let attempt = 0; attempt < SETTLE_ATTEMPTS; attempt++) {
    await sleep(SETTLE_POLL_MS);
    const count = await elasticsearch.count(dataStream);
    unchangedPolls = count === lastCount ? unchangedPolls + 1 : 0;
    if (unchangedPolls === SETTLED_AFTER_UNCHANGED_POLLS) {
      return;
    }
    lastCount = count;
  }
};

/**
 * Returns the project to an empty map: Kibana forgets the unit and revokes the keys it
 * minted for it, the data the unit wrote is deleted, and the controller tears the
 * collector down.
 */
export const runReset = async (
  environment: DevEnvironment,
  { platform }: ResetOptions
): Promise<void> => {
  const { kibana, elasticsearch, kubectl, state, log } = environment;
  const context = getPlatformContext(environment);

  // Read the destinations before the unit is gone.
  const dataStreams = await listUnitDataStreams(environment);

  try {
    await kibana.resetUnit();
    log.info('Kibana cleared the unit and revoked its API keys.');
  } catch (error) {
    if (!(error instanceof KibanaRequestError) && !(error instanceof TypeError)) {
      throw error;
    }
    log.warning(`Kibana could not reset the unit (${(error as Error).message}); continuing.`);
  }
  clearSourceKeyCache(state);

  // Kibana's reset does not unpublish, so the StreamUnit is deleted the way ECP would on
  // project cleanup. The controller removes the collector and its Kafka topics with it.
  const streamUnit = {
    kind: 'streamunit',
    name: UNIT_ID,
    namespace: projectNamespace(context.targetId),
  };
  if (await kubectl.get(streamUnit)) {
    // A running ingest collector would bring the unit's topics back as soon as they are deleted.
    log.info('Stopping the ingest collector while the unit is deleted…');
    const startIngestCollector = await stopIngestCollector(context);
    try {
      await kubectl.delete(streamUnit);
      log.info(`Deleted StreamUnit ${UNIT_ID}. Waiting for its collector to stop…`);
      await waitForUnitCollectorGone(context);
    } catch (error) {
      await startIngestCollector();
      throw error;
    }
    // With --platform the ingest collector is removed below, so it is not started again.
    if (!platform) {
      log.info('Starting the ingest collector again…');
      await startIngestCollector();
    }
    // The stopped collector's last statistics travel through Kafka to the index collector.
    // Deleting the data stream before they land would bring it back with stale numbers.
    await waitForCountToSettle(elasticsearch, STREAMS_METRICS_DATA_STREAM);
  } else {
    log.info(`No StreamUnit ${UNIT_ID} to delete.`);
  }

  const toDelete = [
    ...dataStreams,
    ...(await elasticsearch.listDataStreams(STREAMS_METRICS_DATA_STREAM)),
  ];
  await elasticsearch.deleteDataStreams(toDelete);
  log.info(`Deleted data streams: ${toDelete.join(', ') || '(none)'}`);

  if (platform) {
    const image = await resolveCollectorImage(context.settings);
    // Reverse order of `setup`: consumers go before what they depend on.
    for (const component of createPlatformComponents(context, image).reverse()) {
      if (component.remove) {
        log.info(`Removing ${component.name}…`);
        await component.remove();
      }
    }
  }
  log.success('Reset. Reload the map.');
};

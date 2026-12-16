/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CollectorImage } from './collector_image';
import { createControllerValues } from './controller_values';
import { createElasticsearchProxy } from './elasticsearch_proxy';
import { createEncryptionKey } from './encryption_key';
import { createIndexCollector } from './index_collector';
import { createIngestCollector } from './ingest_collector';
import { createKafkaClientFreshness } from './kafka_clients';
import { createLegacyDevFlowCleanup } from './legacy_dev_flow';
import { createStreamUnitHygiene } from './stream_units';
import type { PlatformComponent, PlatformContext } from './types';

export type { CheckResult, CheckState, PlatformComponent, PlatformContext } from './types';
export { resolveCollectorImage } from './collector_image';
export type { CollectorImage } from './collector_image';
export { createIngestPortForward } from './ingest_collector';
export { getEncryptionKeyDir } from './encryption_key';
export { stopIngestCollector } from './kafka_clients';
export { checkUnitDeployment, waitForUnitCollectorGone, waitForUnitReady } from './stream_units';

/**
 * Every piece of the local platform, in the order `setup` brings them up. The order matters:
 * collectors need Elasticsearch to have an address before they start, and the ingest
 * collector validates sources against a registry that unregistered units would break.
 */
export const createPlatformComponents = (
  context: PlatformContext,
  image: CollectorImage
): PlatformComponent[] => [
  createLegacyDevFlowCleanup(context),
  createElasticsearchProxy(context),
  createControllerValues(context),
  createEncryptionKey(context),
  createStreamUnitHygiene(context),
  createIngestCollector(context, image),
  createIndexCollector(context, image),
  createKafkaClientFreshness(context),
];

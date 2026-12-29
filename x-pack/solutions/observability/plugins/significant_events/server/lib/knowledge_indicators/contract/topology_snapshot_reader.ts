/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TopologySnapshotProperties } from '@kbn/significant-events-schema';

/**
 * Reads the service topology of one space: the entity and dependency features of the given sources
 * as nodes and edges. Read-only. The caller picks the sources; the reader does not check that they
 * exist or are enabled.
 */
export interface TopologySnapshotReader {
  /**
   * The topology of the given sources. `truncated` is true when the read reached its limit and
   * some features are left out.
   */
  get(sourceIds: string[]): Promise<TopologySnapshotProperties>;
}

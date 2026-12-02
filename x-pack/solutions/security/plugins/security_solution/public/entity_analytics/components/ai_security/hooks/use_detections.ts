/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import {
  buildDetections,
  type DetectionCount,
  type Detections,
} from '../sessions/build_detections';
import type { AgentInventoryRow } from '../types';

const EMPTY: Detections = { strip: [], topByRow: new Map() };

/**
 * The detections strip and each row's top detection, from the alerts found in the agents' sessions.
 * The counts come from the session route, so they don't depend on Entity Store.
 */
export const useDetections = (
  rows: readonly AgentInventoryRow[],
  counts: readonly DetectionCount[]
): Detections =>
  useMemo(() => (counts.length > 0 ? buildDetections(counts, rows) : EMPTY), [counts, rows]);

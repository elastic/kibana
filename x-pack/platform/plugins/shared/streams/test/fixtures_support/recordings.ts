/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import type { StreamsUnit } from '@kbn/streams-schema';
import { resolveMetricTemplates } from './metrics/dynamic_templates';
import type { MetricsDocument } from './metrics/rebase_recorded_metrics';
import { readArchiveDocuments } from './metrics/read_archive';
import { RECORDINGS_DIR } from './distributor/load_recording';

interface RecordingManifest {
  window: { start: string; end: string };
}

/** The unit, the expected stats and the metrics a recording holds. */
export interface RecordingFiles {
  unit: StreamsUnit.Configuration;
  expectedStats: { components: Record<string, unknown> };
  /** The answer to the request of `componentsWithAllIncludes(unit)` for the same window. */
  expectedStatsWithIncludes: { components: Record<string, unknown> };
  manifest: RecordingManifest;
  documents: MetricsDocument[];
  /** The dynamic template of each metric field, as the real stack mapped it. */
  metricTemplates: Record<string, string>;
}

const readJson = <T>(recording: string, file: string): T =>
  JSON.parse(readFileSync(join(RECORDINGS_DIR, recording, file), 'utf8'));

export const loadRecordingFiles = (recording: string): RecordingFiles => ({
  unit: readJson(recording, 'unit.json'),
  expectedStats: readJson(recording, 'expected_stats.json'),
  expectedStatsWithIncludes: readJson(recording, 'expected_stats_with_includes.json'),
  manifest: readJson(recording, 'manifest.json'),
  documents: readArchiveDocuments(join(RECORDINGS_DIR, recording, 'metrics', 'data.json.gz')),
  metricTemplates: resolveMetricTemplates(readJson(recording, join('metrics', 'mappings.json'))),
});

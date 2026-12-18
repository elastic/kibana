/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MetricsEsClient } from './metrics/load_recorded_metrics';
import { deleteRecordedMetrics, loadRecordedMetrics } from './metrics/load_recorded_metrics';
import { createRunUnitId, rebaseRecordedMetrics } from './metrics/rebase_recorded_metrics';
import { collectSeriesChecks, shiftSeriesStarts } from './metrics/stats_paths';
import { loadRecordingFiles } from './recordings';
import type { RecordingFiles } from './recordings';

export interface ReplayedMetrics {
  /** The run-unique unit id that the metrics carry. Use it as the unit id of the test. */
  unitId: string;
  /** The recorded window, moved to where the metrics now are. */
  window: { start: string; end: string };
  unit: RecordingFiles['unit'];
  /** The recorded stats, with series buckets moved to the replayed time. Series are included. */
  expectedStats: { components: unknown };
  /** The same for the request of `componentsWithAllIncludes(unit)`. */
  expectedStatsWithIncludes: { components: unknown };
  /** Removes this run's metrics. Call it in `afterAll`. */
  remove: () => Promise<void>;
}

/**
 * Loads the recorded metrics of a recording into the data stream, moved to just before now, under
 * a run-unique unit id. The stats of the returned window equal `expectedStats`.
 *
 * By default the shift is rounded to the bucket width of the recorded series, so every document
 * falls in the bucket it was recorded in and the series compare exactly. With `exactShift`, the
 * newest document lands exactly on `anchor`, and only the series totals and rules can be compared.
 */
export const replayRecordedMetrics = async ({
  esClient,
  recording,
  unitId = createRunUnitId(recording),
  anchor = new Date(Date.now() - 20_000),
  exactShift = false,
}: {
  esClient: MetricsEsClient;
  recording: string;
  unitId?: string;
  anchor?: Date;
  /** Put the newest document exactly on `anchor`. The series buckets then differ from the recording. */
  exactShift?: boolean;
}): Promise<ReplayedMetrics> => {
  const { unit, expectedStats, expectedStatsWithIncludes, manifest, documents, metricTemplates } =
    loadRecordingFiles(recording);

  const { documents: rebased, shiftMs } = rebaseRecordedMetrics({
    documents,
    anchor,
    unitId,
    roundShiftToMs: exactShift
      ? undefined
      : collectSeriesChecks(expectedStats.components)[0]?.bucketMs,
  });
  await loadRecordedMetrics({ esClient, documents: rebased, metricTemplates });

  return {
    unitId,
    window: {
      start: new Date(Date.parse(manifest.window.start) + shiftMs).toISOString(),
      end: new Date(Date.parse(manifest.window.end) + shiftMs).toISOString(),
    },
    unit,
    expectedStats: {
      components: shiftSeriesStarts(expectedStats.components, shiftMs),
    },
    expectedStatsWithIncludes: {
      components: shiftSeriesStarts(expectedStatsWithIncludes.components, shiftMs),
    },
    remove: () => deleteRecordedMetrics({ esClient, unitId }),
  };
};

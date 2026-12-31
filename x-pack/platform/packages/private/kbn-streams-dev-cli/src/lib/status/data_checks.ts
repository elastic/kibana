/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getUnitDestinationWritePatterns } from '@kbn/streams-schema';
import { STREAMS_METRICS_DATA_STREAM } from '../../config/constants';
import type { DevEnvironment } from '../environment';
import type { CheckResult } from '../platform';

/**
 * What has arrived in Elasticsearch: documents and failure-store documents per destination
 * of the published unit, and the metrics the map's statistics are computed from.
 */
export const checkData = async ({
  kibana,
  elasticsearch,
}: DevEnvironment): Promise<CheckResult[]> => {
  const published = await kibana.getUnit().catch(() => undefined);
  const targets = new Set(
    (published?.unit.destinations ?? [])
      .filter(({ type }) => type === 'elasticsearch')
      .flatMap((destination) => getUnitDestinationWritePatterns(destination))
  );

  const checks: CheckResult[] = [];
  for (const target of targets) {
    const [documents, failures] = await Promise.all([
      elasticsearch.count(target),
      elasticsearch.count(`${target}::failures`),
    ]);
    checks.push({
      state: documents > 0 ? 'ok' : 'warning',
      label: `Documents in ${target}`,
      detail: `${documents} indexed, ${failures} in the failure store`,
      ...(documents > 0 ? {} : { fix: 'run `traffic`' }),
    });
  }

  const metrics = await elasticsearch.count(STREAMS_METRICS_DATA_STREAM);
  checks.push({
    state: metrics > 0 ? 'ok' : 'warning',
    label: `Unit and source metrics in ${STREAMS_METRICS_DATA_STREAM}`,
    detail: `${metrics} documents`,
    ...(metrics > 0
      ? {}
      : { fix: 'run `traffic`: collectors only report while records flow through them' }),
  });
  return checks;
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { apiTest } from '@kbn/scout';
import { CiStatsReporter } from '@kbn/ci-stats-reporter';

const IGNORED_FIELDS = [
  // The following fields are returned by the _field_caps API but aren't counted
  // towards the index field limit.
  '_seq_no',
  '_id',
  '_version',
  '_field_names',
  '_ignored',
  '_feature',
  '_index',
  '_routing',
  '_source',
  '_type',
  '_nested_path',
  '_timestamp',
  // migrationVersion is dynamic so will be anywhere between 1..type count
  // depending on which objects are present in the index when querying the
  // field caps API. See https://github.com/elastic/kibana/issues/70815
  'migrationVersion',
];

const SAVED_OBJECTS_FIELD_COUNT_GROUP = 'Saved Objects .kibana field count';
/** Proves the capture ran; lets ci-stats distinguish skipped tests from empty results. */
const CI_STATS_CAPTURED_METRIC_ID = '__ci_stats_captured__';

// Selected on PRs that change saved object type files through the implicit consumers overlay in
// .buildkite/scripts/steps/test/scout/scout_implicit_consumers.ts, and on every merge by
// .buildkite/scripts/saved_object_field_metrics.sh.
apiTest.describe('Saved Objects Field Count', { tag: ['@local-stateful-classic'] }, () => {
  apiTest('capture', async ({ esClient, log }) => {
    const reporter = CiStatsReporter.fromEnv(log);

    log.debug('Saved Objects field count metrics starting');

    const { fields } = await esClient.fieldCaps({
      index: '.kibana',
      fields: '*',
    });

    const fieldCountPerTypeMap = Object.keys(fields)
      .map((field) => field.split('.')[0])
      .filter((field) => !IGNORED_FIELDS.includes(field))
      .reduce((accumulator, field) => {
        accumulator.set(field, (accumulator.get(field) ?? 0) + 1);
        return accumulator;
      }, new Map<string, number>());

    const metrics = [
      {
        group: SAVED_OBJECTS_FIELD_COUNT_GROUP,
        id: CI_STATS_CAPTURED_METRIC_ID,
        value: 1,
      },
      ...Array.from(fieldCountPerTypeMap.entries())
        .sort(([typeA], [typeB]) => typeA.localeCompare(typeB))
        .map(([type, count]) => ({
          group: SAVED_OBJECTS_FIELD_COUNT_GROUP,
          id: type,
          value: count,
        })),
    ];

    log.debug(
      'Saved Objects field count metrics:\n',
      metrics.map(({ id, value }) => `${id}:${value}`).join('\n')
    );

    await reporter.metrics(metrics);
    log.debug('Saved Objects field count metrics done');
  });
});

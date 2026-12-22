/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import type { RulesClientApi } from '@kbn/alerting-v2-plugin/server';
import { ALERT_EVENTS_MAPPINGS } from '@kbn/alerting-v2-schemas';
import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import { ManagedRuleReader } from '../managed_rule_reader';
import { MINUTE_MS } from '../../../../common/time';

const WINDOW_START = Date.UTC(2026, 10, 13, 10, 0);

function createRow({
  ruleId,
  minute,
  data,
  spaceId = 'default',
  type = 'signal',
  source = 'internal',
}: {
  ruleId: string;
  /** Minutes after the window start the row was indexed at. */
  minute: number;
  data: Record<string, unknown>;
  spaceId?: string;
  type?: string;
  source?: string;
}) {
  const timestamp = new Date(WINDOW_START + minute * MINUTE_MS).toISOString();
  return {
    '@timestamp': timestamp,
    scheduled_timestamp: timestamp,
    type,
    space_id: spaceId,
    rule: { id: ruleId, version: 1 },
    source,
    data,
  };
}

// Runs as the test cluster's superuser against the real `.rule-events` mapping, where `data` is
// `flattened` and ES|QL reads its leaves through `FIELD_EXTRACT`.
describe('ManagedRuleReader.queryRuleEvents', () => {
  jest.setTimeout(10 * 60 * 1000);

  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;
  let reader: ManagedRuleReader;

  beforeAll(async () => {
    const { startES } = createTestServers({ adjustTimeout: jest.setTimeout });
    esServer = await startES();
    esClient = esServer.es.getClient();
    await esClient.indices.putIndexTemplate({
      name: ALERT_EVENTS_DATA_STREAM,
      index_patterns: [ALERT_EVENTS_DATA_STREAM],
      data_stream: { hidden: true },
      template: { mappings: ALERT_EVENTS_MAPPINGS },
    });
    await esClient.indices.createDataStream({ name: ALERT_EVENTS_DATA_STREAM });
    reader = new ManagedRuleReader(
      {} as Pick<RulesClientApi, 'findRules'>,
      esClient,
      loggingSystemMock.createLogger(),
      'default'
    );
  });

  afterAll(async () => {
    // Teardown only: a failure to stop must not hide the test result.
    await esServer?.stop().catch(() => {});
  });

  it('reads only the signal documents of its space and the given writers written since the start', async () => {
    const rows = [
      createRow({ ruleId: 'rule-a', minute: 0, data: { count: 3 } }),
      createRow({ ruleId: 'rule-b', minute: 5, data: { count: 4 }, source: 'backfill' }),
      createRow({ ruleId: 'rule-a', minute: -1, data: { count: 8 } }),
      createRow({ ruleId: 'rule-a', minute: 0, data: { count: 7 }, source: 'someone_else' }),
      // Another rule writing to the same source, as any rule in the space can.
      createRow({ ruleId: 'rule-x', minute: 0, data: { count: 9 } }),
      createRow({ ruleId: 'rule-a', minute: 0, data: { count: 6 }, spaceId: 'other' }),
      createRow({ ruleId: 'rule-a', minute: 0, data: { count: 5 }, type: 'alert' }),
    ];
    await esClient.bulk({
      operations: rows.flatMap((row) => [{ create: { _index: ALERT_EVENTS_DATA_STREAM } }, row]),
      refresh: true,
    });
    const read = (spaceReader: ManagedRuleReader) =>
      spaceReader.queryRuleEvents({
        writers: [{ source: 'internal', ruleIds: ['rule-a'] }, { source: 'backfill' }],
        writtenFrom: WINDOW_START,
        commands: [
          'EVAL count = TO_LONG(FIELD_EXTRACT(data, "count"))',
          'KEEP count',
          'SORT count',
        ],
      });

    expect(await read(reader)).toEqual([{ count: 3 }, { count: 4 }]);

    // The other space's scope reads only that space's document, whatever the commands ask for.
    const otherSpaceReader = new ManagedRuleReader(
      {} as Pick<RulesClientApi, 'findRules'>,
      esClient,
      loggingSystemMock.createLogger(),
      'other'
    );
    expect(await read(otherSpaceReader)).toEqual([{ count: 6 }]);
  });
});

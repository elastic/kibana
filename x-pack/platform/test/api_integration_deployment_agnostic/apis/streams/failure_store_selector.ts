/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import type { DeploymentAgnosticFtrProviderContext } from '../../ftr_provider_context';
import { executeEsql, indexDocument } from './helpers/requests';

export default function ({ getService }: DeploymentAgnosticFtrProviderContext) {
  const esClient = getService('es');

  // Parentheses are valid in a stream name, and #306971 was reported on a name shaped like this one.
  const STREAM_NAME = 'logs-failure-selector_(gke)_stream';
  const QUOTED_QUERY = `FROM "${STREAM_NAME}::failures" | STATS count = COUNT(*)`;
  const UNQUOTED_QUERY = `FROM ${STREAM_NAME}::failures | STATS count = COUNT(*)`;

  describe('Failure store ES|QL selector', () => {
    before(async () => {
      await esClient.indices.putIndexTemplate({
        name: STREAM_NAME,
        index_patterns: [STREAM_NAME],
        data_stream: {},
        template: {
          settings: { 'index.default_pipeline': 'logs@default-pipeline' },
          mappings: { properties: { count: { type: 'long' } } },
        },
      });
      await esClient.indices.createDataStream({ name: STREAM_NAME });
      await esClient.indices.putDataStreamOptions({
        name: STREAM_NAME,
        failure_store: { enabled: true },
      });
    });

    after(async () => {
      await esClient.indices.deleteDataStream({ name: STREAM_NAME }).catch(() => {});
      await esClient.indices.deleteIndexTemplate({ name: STREAM_NAME }).catch(() => {});
    });

    it('accepts a quoted failure store selector for a stream name with parentheses', async () => {
      // A document that does not match the mapping above, so the failure store has content.
      await indexDocument(esClient, STREAM_NAME, {
        '@timestamp': new Date().toISOString(),
        count: 'not-a-number',
      });

      const { columns } = await executeEsql(esClient, QUOTED_QUERY);

      // Failure store writes are asynchronous, so this asserts that Elasticsearch accepts the
      // quoted selector and reads the failure store, not that the document above has landed.
      expect(columns.map(({ name }) => name)).to.eql(['count']);
    });

    it('rejects the same selector when it is not quoted', async () => {
      let error: Error | undefined;
      try {
        await executeEsql(esClient, UNQUOTED_QUERY);
      } catch (e) {
        error = e as Error;
      }

      expect(error).not.to.be(undefined);
      expect(error?.message).to.match(/mismatched input|parsing/i);
    });
  });
}

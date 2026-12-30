/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import type { DeploymentAgnosticFtrProviderContext } from '../../ftr_provider_context';
import { executeEsql } from './helpers/requests';

export default function ({ getService }: DeploymentAgnosticFtrProviderContext) {
  const esClient = getService('es');

  // Parentheses are valid in a stream name, and #306971 was reported on a name shaped like this one.
  const STREAM_NAME = 'logs-failure-selector-(gke)-stream';
  const PIPELINE_NAME = 'streams-failure-selector@pipeline';
  const COMPONENT_TEMPLATE_NAME = 'streams-failure-selector@mappings';
  const QUOTED_QUERY = `FROM "${STREAM_NAME}::failures" | STATS count = COUNT(*)`;
  const UNQUOTED_QUERY = `FROM ${STREAM_NAME}::failures | STATS count = COUNT(*)`;

  /**
   * Waits until a document has been rejected into the failure store. Failure store writes and the
   * index behind `<data stream>::failures` are both created asynchronously, so the query below
   * cannot run until this settles. Same approach as the dataset quality failure store suites.
   */
  const waitForFailureStoreDocument = async (dataStream: string, timeoutMs = 60000) => {
    const deadline = Date.now() + timeoutMs;
    let lastCount = 0;

    while (Date.now() < deadline) {
      await esClient.indices.refresh(
        { index: `${dataStream}::failures`, ignore_unavailable: true, expand_wildcards: 'open' },
        { ignore: [404] },
      );
      const { count } = await esClient.count(
        { index: `${dataStream}::failures`, ignore_unavailable: true },
        { ignore: [404] },
      );
      lastCount = count;
      if (count > 0) {
        return count;
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }

    throw new Error(
      `No document reached the failure store of ${dataStream} within ${timeoutMs}ms (last count: ${lastCount})`,
    );
  };

  describe('Failure store ES|QL selector', () => {
    before(async () => {
      // The pipeline rejects every document, which is how a document gets routed into the
      // failure store, and the component template is what enables the failure store itself.
      await esClient.ingest.putPipeline({
        id: PIPELINE_NAME,
        processors: [{ fail: { message: 'rejected by the failure store selector test' } }],
      });
      await esClient.cluster.putComponentTemplate({
        name: COMPONENT_TEMPLATE_NAME,
        template: { data_stream_options: { failure_store: { enabled: true } } },
      });
      await esClient.indices.putIndexTemplate({
        name: STREAM_NAME,
        index_patterns: [STREAM_NAME],
        priority: 500,
        composed_of: [COMPONENT_TEMPLATE_NAME, 'logs@mappings', 'logs@settings', 'ecs@mappings'],
        allow_auto_create: true,
        data_stream: { hidden: false },
        template: { settings: { default_pipeline: PIPELINE_NAME } },
      });
      await esClient.indices.createDataStream({ name: STREAM_NAME });
    });

    after(async () => {
      await esClient.indices.deleteDataStream({ name: STREAM_NAME }).catch(() => {});
      await esClient.indices.deleteIndexTemplate({ name: STREAM_NAME }).catch(() => {});
      await esClient.cluster
        .deleteComponentTemplate({ name: COMPONENT_TEMPLATE_NAME })
        .catch(() => {});
      await esClient.ingest.deletePipeline({ id: PIPELINE_NAME }).catch(() => {});
    });

    it('accepts a quoted failure store selector for a stream name with parentheses', async () => {
      await esClient.index({
        index: STREAM_NAME,
        document: { '@timestamp': new Date().toISOString(), message: 'rejected on purpose' },
        refresh: 'wait_for',
      });
      await waitForFailureStoreDocument(STREAM_NAME);

      const { columns } = await executeEsql(esClient, QUOTED_QUERY);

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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { emptyAssets } from '@kbn/streams-schema';
import type { DeploymentAgnosticFtrProviderContext } from '../../ftr_provider_context';
import type { StreamsSupertestRepositoryClient } from './helpers/repository_client';
import { createStreamsRepositoryAdminClient } from './helpers/repository_client';
import { disableStreams, enableStreams, executeEsql, putStream } from './helpers/requests';

export default function ({ getService }: DeploymentAgnosticFtrProviderContext) {
  const config = getService('config');
  const roleScopedSupertest = getService('roleScopedSupertest');
  const esClient = getService('es');
  const isServerless = !!config.get('serverless');

  // Parentheses are valid in a stream name, and #306971 was reported on a name shaped like this one.
  const STREAM_NAME = 'logs-failure-selector-(gke)-stream';
  const PIPELINE_NAME = 'streams-failure-selector@pipeline';
  const QUOTED_QUERY = `FROM "${STREAM_NAME}::failures" | STATS count = COUNT(*)`;
  const UNQUOTED_QUERY = `FROM ${STREAM_NAME}::failures | STATS count = COUNT(*)`;

  let apiClient: StreamsSupertestRepositoryClient;

  // On serverless the failure store is configured through the streams plugin and this project does
  // not let the test build one the same way, so what runs here is the stateful path.
  (isServerless ? describe.skip : describe)('Failure store ES|QL selector', () => {
    before(async () => {
      apiClient = await createStreamsRepositoryAdminClient(roleScopedSupertest);
      await enableStreams(apiClient);

      // The pipeline rejects every document, so the index request is what routes the document into
      // the failure store. The priority has to stay above the built-in logs@template, which also
      // matches this name and would otherwise win and index the document normally.
      await esClient.ingest.putPipeline({
        id: PIPELINE_NAME,
        processors: [{ fail: { message: 'rejected by the failure store selector test' } }],
      });
      await esClient.indices.putIndexTemplate({
        name: STREAM_NAME,
        index_patterns: [STREAM_NAME],
        priority: 500,
        data_stream: {},
        template: { settings: { 'index.default_pipeline': PIPELINE_NAME } },
      });
      await esClient.indices.createDataStream({ name: STREAM_NAME });

      // The failure store is enabled through the stream definition, the same way the
      // preconfigured streams do it, so this works on serverless as well.
      await putStream(apiClient, STREAM_NAME, {
        ...emptyAssets,
        stream: {
          type: 'classic',
          description: '',
          ingest: {
            lifecycle: { inherit: {} },
            processing: { steps: [] },
            settings: {},
            classic: {},
            failure_store: { lifecycle: { enabled: {} } },
          },
        },
      });
    });

    after(async () => {
      await disableStreams(apiClient);
      await esClient.indices.deleteDataStream({ name: STREAM_NAME }).catch(() => {});
      await esClient.indices.deleteIndexTemplate({ name: STREAM_NAME }).catch(() => {});
      await esClient.ingest.deletePipeline({ id: PIPELINE_NAME }).catch(() => {});
    });

    it('accepts a quoted failure store selector for a stream name with parentheses', async () => {
      const response = await esClient.index({
        index: STREAM_NAME,
        document: { '@timestamp': new Date().toISOString(), message: 'rejected on purpose' },
        refresh: 'wait_for',
      });
      // The redirect into the failure store happens during the index request, and the response
      // says it was used.
      expect((response as unknown as { failure_store?: string }).failure_store).to.eql('used');

      const { columns, values } = await executeEsql(esClient, QUOTED_QUERY);

      expect(columns.map(({ name }) => name)).to.eql(['count']);
      expect(values).to.eql([[1]]);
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

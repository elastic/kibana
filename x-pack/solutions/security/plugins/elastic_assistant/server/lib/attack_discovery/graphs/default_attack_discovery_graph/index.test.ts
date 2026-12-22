/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { BaseLLM } from '@langchain/core/language_models/llms';
import { FakeLLM } from '@langchain/core/utils/testing';
import { ModelRefusalError } from '@kbn/langchain/server';

import { getDefaultAttackDiscoveryGraph } from '.';
import { getRawAttackDiscoveriesMock } from '../../../../__mocks__/raw_attack_discoveries';

const prompts = {
  continue: 'continue prompt',
  default: 'default prompt',
  detailsMarkdown: 'details markdown',
  entitySummaryMarkdown: 'entity summary',
  insights: 'insights prompt',
  mitreAttackTactics: 'mitre tactics',
  refine: 'refine prompt',
  summaryMarkdown: 'summary markdown',
  title: 'title prompt',
};

describe('getDefaultAttackDiscoveryGraph', () => {
  describe('when the model refuses', () => {
    const refusal = () =>
      new ModelRefusalError({
        connectorId: 'mock-connector',
        partialContentLength: 0,
        refusal: 'The response was stopped by the provider content filter.',
      });

    const getGraph = (responses: Array<string | Error>) => {
      const fake = new FakeLLM({ response: '' });
      fake._call = async () => {
        const next = responses.shift();
        if (next instanceof Error) {
          throw next;
        }
        return next ?? '';
      };

      return getDefaultAttackDiscoveryGraph({
        anonymizationFields: [],
        esClient: {} as ElasticsearchClient,
        llm: fake as unknown as BaseLLM,
        prompts,
        size: 10,
      });
    };

    const invoke = (graph: ReturnType<typeof getGraph>) =>
      graph.invoke({ anonymizedDocuments: [{ metadata: {}, pageContent: 'alert 1' }] });

    it('in the refine call, ends with the unrefined results instead of failing the run', async () => {
      const graph = getGraph([getRawAttackDiscoveriesMock(), refusal()]);

      const result = await invoke(graph);

      expect(result.insights).not.toBeNull();
      expect(result.insights).toEqual(result.unrefinedResults);
      expect(result.errors).toEqual([
        expect.stringContaining('using the unrefined results from the generate call'),
      ]);
    });

    it('in the generate call, still fails the run', async () => {
      const graph = getGraph([refusal()]);

      await expect(invoke(graph)).rejects.toThrow('refused to complete the response');
    });
  });
});

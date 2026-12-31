/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionsClient } from '@kbn/actions-plugin/server';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { ApiConfig } from '@kbn/elastic-assistant-common';
import type { InferenceClient } from '@kbn/inference-common';
import type { AnonymizationFieldResponse } from '@kbn/elastic-assistant-common/impl/schemas';
import { ModelRefusalError } from '@kbn/langchain/server';
import type { PublicMethodsOf } from '@kbn/utility-types';

import { invokeAttackDiscoveryGraph } from '.';

type ModelStep = string | Error | ((prompt: string) => string);

// Responses the fake model returns, in order; the last one repeats when the graph keeps calling.
let modelSteps: ModelStep[] = [];
let modelPrompts: string[] = [];

jest.mock('@kbn/langchain/server', () => {
  const actual = jest.requireActual('@kbn/langchain/server');
  const { FakeLLM: Fake } = jest.requireActual('@langchain/core/utils/testing');

  return {
    ...actual,
    ActionsClientLlm: jest.fn().mockImplementation(() => {
      const fake = new Fake({ response: '' });
      fake._call = async (prompt: string) => {
        modelPrompts.push(prompt);
        const step = modelSteps.length > 1 ? modelSteps.shift() : modelSteps[0];
        if (step instanceof Error) {
          throw step;
        }
        return typeof step === 'function' ? step(prompt) : (step ?? '');
      };
      return fake;
    }),
    getLangSmithTracer: jest.fn().mockReturnValue([]),
  };
});

jest.mock('../../../../../../lib/attack_discovery/prompts', () => ({
  getAttackDiscoveryPrompts: jest.fn().mockResolvedValue({
    continue: 'continue prompt',
    default: 'default prompt',
    detailsMarkdown: 'details markdown',
    entitySummaryMarkdown: 'entity summary',
    insights: 'insights prompt',
    mitreAttackTactics: 'mitre tactics',
    refine: 'refine prompt',
    summaryMarkdown: 'summary markdown',
    title: 'title prompt',
  }),
}));

const anonymizationFields = [
  { id: '1', field: '_id', allowed: true, anonymized: false },
  { id: '2', field: 'host.name', allowed: true, anonymized: true },
] as AnonymizationFieldResponse[];

const REAL_IDS = ['real-alert-id-0001', 'real-alert-id-0002', 'real-alert-id-0003'];

const getEsClient = (ids: string[]) =>
  ({
    search: jest.fn().mockResolvedValue({
      hits: {
        hits: ids.map((id, index) => ({
          _id: id,
          fields: { _id: [id], 'host.name': [`host-${index}`] },
        })),
      },
    }),
  }) as unknown as ElasticsearchClient;

// a model response that cites the aliases it was shown; the refine prompt carries the generated
// discoveries and not the alert documents, so the aliases seen in the generate prompt are reused
const citeShownAliases = (title: string) => {
  let aliases: string[] = [];

  return (prompt: string) => {
    const shown = [...prompt.matchAll(/_id,([A-Za-z]+\d+)/g)].map(([, alias]) => alias);
    aliases = shown.length > 0 ? shown : aliases;

    return JSON.stringify({
      insights: [
        {
          alertIds: aliases.slice(0, 2),
          detailsMarkdown: 'details',
          entitySummaryMarkdown: 'entity',
          mitreAttackTactics: ['Execution'],
          summaryMarkdown: 'summary',
          title,
        },
      ],
    });
  };
};

describe('invokeAttackDiscoveryGraph with the shared package graph', () => {
  const apiConfig: ApiConfig = { actionTypeId: '.bedrock', connectorId: 'legacy-connector' };
  let logger: Logger;

  const invoke = ({
    apiConfig: apiConfigOverride = apiConfig,
    esClient = getEsClient(REAL_IDS),
    filter,
    inferenceClient,
    onNewReplacements = jest.fn(),
  }: {
    apiConfig?: ApiConfig;
    esClient?: ElasticsearchClient;
    filter?: Record<string, unknown>;
    inferenceClient?: InferenceClient;
    onNewReplacements?: jest.Mock;
  } = {}) =>
    invokeAttackDiscoveryGraph({
      actionsClient: {} as PublicMethodsOf<ActionsClient>,
      alertsIndexPattern: '.alerts-security.alerts-default',
      anonymizationFields,
      apiConfig: apiConfigOverride,
      connectorTimeout: 30000,
      esClient,
      filter,
      inferenceClient,
      latestReplacements: {},
      logger,
      onNewReplacements,
      savedObjectsClient: {} as SavedObjectsClientContract,
      size: 10,
    });

  beforeEach(() => {
    modelSteps = [];
    modelPrompts = [];
    logger = { debug: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  });

  it('shows the model short aliases, and returns the real alert ids in the discoveries and the documents', async () => {
    const respond = citeShownAliases('generated');
    modelSteps = [respond, (prompt) => respond(prompt).replace('generated', 'refined')];

    const { attackDiscoveries, anonymizedAlerts } = await invoke();

    expect(modelPrompts.length).toBe(2); // generate, then refine
    // the alias prefix is A, AL or ID, depending on what the (random) anonymized alert text contains
    expect(modelPrompts[0]).toMatch(/_id,(A|AL|ID)1\n/);
    REAL_IDS.forEach((id) => expect(modelPrompts[0]).not.toContain(id));

    expect(attackDiscoveries).toEqual([
      expect.objectContaining({ title: 'refined', alertIds: [REAL_IDS[0], REAL_IDS[1]] }),
    ]);
    expect(anonymizedAlerts.map(({ pageContent }) => pageContent)).toEqual(
      REAL_IDS.map((id) => expect.stringContaining(`_id,${id}`))
    );
  });

  it('reports the replacements created while retrieving the alerts', async () => {
    const respond = citeShownAliases('generated');
    modelSteps = [respond, (prompt) => respond(prompt).replace('generated', 'refined')];
    const onNewReplacements = jest.fn();

    await invoke({ onNewReplacements });

    expect(onNewReplacements).toHaveBeenCalled();
    const latest = onNewReplacements.mock.calls[onNewReplacements.mock.calls.length - 1][0];
    expect(Object.values(latest)).toEqual(expect.arrayContaining(['host-0', 'host-1', 'host-2']));
  });

  it('returns the unrefined discoveries when the refine call is refused', async () => {
    modelSteps = [
      citeShownAliases('unrefined'),
      new ModelRefusalError({
        connectorId: 'legacy-connector',
        partialContentLength: 0,
        refusal: 'The response was stopped by the provider content filter.',
      }),
    ];

    const { attackDiscoveries } = await invoke();

    expect(attackDiscoveries).toEqual([
      expect.objectContaining({ title: 'unrefined', alertIds: [REAL_IDS[0], REAL_IDS[1]] }),
    ]);
  });

  it('fails the run when the generate call is refused', async () => {
    modelSteps = [
      new ModelRefusalError({
        connectorId: 'legacy-connector',
        partialContentLength: 0,
        refusal: 'The response was stopped by the provider content filter.',
      }),
    ];

    await expect(invoke()).rejects.toThrow('refused to complete the response');
  });

  it('fails with the generation attempts error once the retries are used up', async () => {
    modelSteps = ['this is not json'];

    await expect(invoke()).rejects.toThrow(/Maximum generation attempts \(\d+\) reached/);
  });

  it('fails with the hallucination error once the hallucination limit is reached', async () => {
    modelSteps = ['{{ host.name hostNameValue }}'];

    await expect(invoke()).rejects.toThrow(/Maximum hallucination failures \(\d+\) reached/);
  });

  it('returns no discoveries and no documents when no alerts are retrieved, without calling the model', async () => {
    modelSteps = [citeShownAliases('never used')];

    const { attackDiscoveries, anonymizedAlerts } = await invoke({ esClient: getEsClient([]) });

    expect(modelPrompts).toEqual([]);
    expect(anonymizedAlerts).toEqual([]);
    expect(attackDiscoveries).toBeNull();
  });

  describe('with a connector that requires a prompt template', () => {
    const templateApiConfig: ApiConfig = {
      actionTypeId: '.inference',
      connectorId: 'template-connector',
    };

    const getTemplateInferenceClient = () => {
      let aliases: string[] = [];
      const chatComplete = jest.fn(
        async ({ template }: { template: { variables: { alerts: string[] } } }) => {
          const shown = [...template.variables.alerts.join('\n').matchAll(/_id,([A-Za-z]+\d+)/g)];
          aliases = shown.length > 0 ? shown.map(([, alias]) => alias) : aliases;

          return {
            content: JSON.stringify({
              insights: [
                {
                  alertIds: aliases.slice(0, 2),
                  detailsMarkdown: 'details',
                  entitySummaryMarkdown: 'entity',
                  mitreAttackTactics: ['Execution'],
                  summaryMarkdown: 'summary',
                  title: 'from the template',
                },
              ],
            }),
          };
        }
      );
      const getConnectorById = jest.fn().mockResolvedValue({
        connectorId: 'template-connector',
        metadata: { capabilities: { templates: { policy: 'required' } } },
      });

      return {
        chatComplete,
        getConnectorById,
        inferenceClient: { chatComplete, getConnectorById } as unknown as InferenceClient,
      };
    };

    it('sends the aliased alerts through the template, and returns the real alert ids', async () => {
      const { chatComplete, inferenceClient } = getTemplateInferenceClient();

      const { attackDiscoveries } = await invoke({ apiConfig: templateApiConfig, inferenceClient });

      expect(chatComplete.mock.calls.length).toBe(2); // generate, then refine
      chatComplete.mock.calls.forEach(([request]) => {
        expect(request).toEqual(
          expect.objectContaining({
            connectorId: 'template-connector',
            template: expect.objectContaining({ id: '.attack-discovery' }),
          })
        );
        const alerts = request.template.variables.alerts.join('\n');
        expect(alerts).toMatch(/_id,(A|AL|ID)1\n/);
        REAL_IDS.forEach((id) => expect(alerts).not.toContain(id));
      });
      expect(modelPrompts).toEqual([]); // the messages path is not used
      expect(attackDiscoveries).toEqual([
        expect.objectContaining({
          title: 'from the template',
          alertIds: [REAL_IDS[0], REAL_IDS[1]],
        }),
      ]);
    });
  });

  describe('the alerts query', () => {
    interface AlertsSearchRequest {
      query: { bool: { filter: Array<{ bool: { filter: Array<Record<string, unknown>> } }> } };
      size: number;
    }

    const getSearchRequest = (esClient: ElasticsearchClient): AlertsSearchRequest =>
      (esClient.search as jest.Mock).mock.calls[0][0];

    const getFilterClauses = (request: AlertsSearchRequest) =>
      request.query.bool.filter[0].bool.filter;

    beforeEach(() => {
      modelSteps = [citeShownAliases('generated'), citeShownAliases('refined')];
    });

    it('keeps the status and time clauses when the filter is a top-level ids filter', async () => {
      const esClient = getEsClient(REAL_IDS);
      const idsFilter = { ids: { values: [REAL_IDS[0]] } };

      await invoke({ esClient, filter: idsFilter });

      const clauses = getFilterClauses(getSearchRequest(esClient));

      expect(clauses).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ bool: expect.objectContaining({ should: expect.any(Array) }) }),
          { bool: { filter: [idsFilter] } },
          expect.objectContaining({ range: expect.any(Object) }),
        ])
      );
      expect(getSearchRequest(esClient).size).toBe(10);
    });

    it('sends any other filter as it is, with the status and time clauses', async () => {
      const esClient = getEsClient(REAL_IDS);
      const boolFilter = { bool: { filter: [{ term: { 'host.name': 'host-a' } }] } };

      await invoke({ esClient, filter: boolFilter });

      expect(getFilterClauses(getSearchRequest(esClient))).toEqual(
        expect.arrayContaining([boolFilter, expect.objectContaining({ range: expect.any(Object) })])
      );
    });
  });
});

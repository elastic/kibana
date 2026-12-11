/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Observable } from 'rxjs';

import type { SearchRequest } from '@elastic/elasticsearch/lib/api/types';
import { schema } from '@kbn/config-schema';
import type { CoreSetup, ElasticsearchClient } from '@kbn/core/server';
import { getKbnServerError, reportServerError } from '@kbn/kibana-utils-server';
import type { PluginSetup as KqlPluginSetup } from '@kbn/kql/server';

import { SELECTIONS_MAX } from '@kbn/controls-constants';

import type {
  OptionsListDSLFetchBody,
  OptionsListRequestBody,
  OptionsListResponse,
} from '../../common/options_list/types';
import { getValidationAggregationBuilder } from './options_list_validation_queries';
import { getSuggestionAggregationBuilder } from './suggestion_queries';

const searchTechniqueSchema = schema.maybe(
  schema.oneOf([schema.literal('exact'), schema.literal('prefix'), schema.literal('wildcard')])
);

const selectedOptionsSchema = schema.maybe(
  schema.oneOf([
    schema.arrayOf(schema.string(), { maxSize: SELECTIONS_MAX }), // maxSize for DoS prevention
    schema.arrayOf(schema.number(), { maxSize: SELECTIONS_MAX }),
  ])
);

const optionsListFetchBodyCommonSchema = schema.object(
  {
    searchString: schema.maybe(schema.string()),
    searchTechnique: searchTechniqueSchema,
    selectedOptions: selectedOptionsSchema,
    ignoreValidations: schema.maybe(schema.boolean()),
    isReload: schema.maybe(schema.boolean()),
    sort: schema.maybe(schema.any()),
    projectRouting: schema.maybe(schema.string({ maxLength: 10000 })),
  },
  { unknowns: 'allow' }
);

const dslFetchBodySchema = optionsListFetchBodyCommonSchema.extends({
  kind: schema.literal('dsl'),
  index: schema.string(),
  size: schema.number(),
  fieldName: schema.string(),
  filters: schema.maybe(schema.any()),
  fieldSpec: schema.maybe(schema.any()),
  runtimeFieldMap: schema.maybe(schema.any()),
  runPastTimeout: schema.maybe(schema.boolean()),
});

export const setupOptionsListSuggestionsRoute = (
  core: CoreSetup,
  getAutocompleteSettings: KqlPluginSetup['autocomplete']['getAutocompleteSettings']
) => {
  const router = core.http.createRouter();

  router.versioned
    .post({
      access: 'internal',
      path: '/internal/controls/optionsList/fetch',
      security: {
        authz: {
          enabled: false,
          reason:
            'This route is opted out from authorization because permissions will be checked by elasticsearch.',
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            body: dslFetchBodySchema,
          },
        },
      },
      async (context, request, response) => {
        try {
          // This route handles DSL only. ES|QL uses the search service to support session replay.
          const suggestionsResponse = await getOptionsListDslSuggestions({
            abortedEvent$: request.events.aborted$,
            request: request.body,
            esClient: (await context.core).elasticsearch.client.asCurrentUser,
            getAutocompleteSettings,
          });

          return response.ok({ body: suggestionsResponse });
        } catch (e) {
          const kbnErr = getKbnServerError(e as Error);
          return reportServerError(response, kbnErr);
        }
      }
    );
};

const getOptionsListDslSuggestions = async ({
  abortedEvent$,
  esClient,
  request,
  getAutocompleteSettings,
}: {
  request: OptionsListDSLFetchBody;
  abortedEvent$: Observable<void>;
  esClient: ElasticsearchClient;
  getAutocompleteSettings: KqlPluginSetup['autocomplete']['getAutocompleteSettings'];
}): Promise<OptionsListResponse> => {
  const abortController = new AbortController();
  abortedEvent$.subscribe(() => abortController.abort());

  const { kind: _kind, index, projectRouting, ...rest } = request;
  const suggestionRequest = rest as OptionsListRequestBody;
  /**
   * Build ES Query
   */
  const { runPastTimeout, filters, runtimeFieldMap, ignoreValidations } = suggestionRequest;
  const { terminateAfter, timeout } = getAutocompleteSettings();
  const timeoutSettings = runPastTimeout
    ? {}
    : { timeout: `${timeout}ms`, terminate_after: terminateAfter };

  const suggestionBuilder = getSuggestionAggregationBuilder(suggestionRequest);
  const validationBuilder = getValidationAggregationBuilder();

  const suggestionAggregation: any = suggestionBuilder.buildAggregation(suggestionRequest) ?? {};
  const validationAggregation: any = ignoreValidations
    ? {}
    : validationBuilder.buildAggregation(suggestionRequest);

  const searchFilter = suggestionBuilder.buildSearchFilter?.(suggestionRequest);

  const body: SearchRequest = {
    size: 0,
    ...timeoutSettings,
    query: {
      bool: {
        filter: [...(filters ?? []), ...(searchFilter ? [searchFilter] : [])],
      },
    },
    aggs: {
      ...suggestionAggregation,
      ...validationAggregation,
    },
    runtime_mappings: {
      ...runtimeFieldMap,
    },
    // Same default as the data plugin search strategy. A data view title can name
    // several concrete indices while only some exist.
    ignore_unavailable: true,
  };

  /**
   * Run ES query
   */
  const rawEsResult = await esClient.search(
    {
      index,
      ...(projectRouting !== undefined && { project_routing: projectRouting }),
      ...body,
    },
    { signal: abortController.signal }
  );

  /**
   * Parse ES response into Options List Response
   */
  const results = suggestionBuilder.parse(rawEsResult, suggestionRequest);
  const totalCardinality = results.totalCardinality;
  const invalidSelections = ignoreValidations
    ? []
    : validationBuilder.parse(rawEsResult, suggestionRequest);

  return {
    suggestions: results.suggestions,
    totalCardinality,
    invalidSelections,
    isPartial: Boolean(rawEsResult.terminated_early || rawEsResult.timed_out),
  };
};

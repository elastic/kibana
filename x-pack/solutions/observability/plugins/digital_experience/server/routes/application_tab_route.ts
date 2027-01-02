/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { lazySchema, z } from '@kbn/zod/v4';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { estypes } from '@elastic/elasticsearch';
import { getRequestAbortedSignal } from './get_request_aborted_signal';
import { APM_API_PRIVILEGE, DIGITAL_EXPERIENCE_API_PRIVILEGES } from '../../common/feature';
import type { OverviewFilters } from '../../common/overview_filters';
import type { DigitalExperienceIndices } from '../../common/indices';
import type { TabFacets } from '../../common/tab_facets';
import { readOverviewFilters } from '../../common/overview_filters_param';
import { createDigitalExperienceTracedEsClient } from '../lib/create_digital_experience_traced_es_client';
import { getIndices } from '../lib/helpers/get_indices';
import { kueryToQuery } from '../lib/helpers/kuery';
import type { DigitalExperienceRouteHandlerResources } from './create_digital_experience_server_route';
import {
  attributesTimeRangeQuery,
  documentFilteredTimeRangeQuery,
  errorsTimeRangeQuery,
  filteredTimeRangeQuery,
  journeyStepsTimeRangeQuery,
  journeyStepTimeRangeQuery,
  journeyTimeRangeQuery,
  networkTimeRangeQuery,
  serviceNameParam,
  stepSuggestionsTimeRangeQuery,
} from './params';

// The routes of one application's tabs (e.g. its errors) share the Overview route's params and
// privileges.

/** One application's data over a time range, optionally of one environment. */
export interface ApplicationSearchParams {
  serviceName: string;
  start: number;
  end: number;
  /** Only this environment's data when set. */
  environment?: string;
  /** Only the data of the selected browser, OS, device and country, and the page loads of the page. */
  filters?: OverviewFilters;
  facets?: TabFacets;
  /** Only the documents this query (the Overview's KQL, as a query) matches. */
  kuery?: estypes.QueryDslQueryContainer;
  /** The index expressions the searches read: this cluster's and the selected remote clusters'. */
  indices: DigitalExperienceIndices;
}

/** A tab's search params and the client that runs its searches. */
export type ApplicationSearch = ApplicationSearchParams & { esClient: TracedElasticsearchClient };

export const APPLICATION_TAB_ROUTE_OPTIONS = { access: 'internal' } as const;

/** The app's read privilege, and APM's for the data it reads. */
export const APPLICATION_TAB_ROUTE_SECURITY = {
  authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read, APM_API_PRIVILEGE] },
};

export const networkApplicationTabRouteParams = lazySchema(() => {
  return z.object({
    path: z.object({
      serviceName: serviceNameParam(),
    }),
    query: networkTimeRangeQuery(),
  });
});

/** The params of a tab's route that also takes the Overview's filters, to narrow its panels. */
export const filteredApplicationTabRouteParams = lazySchema(() => {
  return z.object({
    path: z.object({
      serviceName: serviceNameParam(),
    }),
    query: filteredTimeRangeQuery(),
  });
});

/** The params of a tab's route whose data has no URL: the filters but the URL text. */
export const documentFilteredApplicationTabRouteParams = lazySchema(() => {
  return z.object({
    path: z.object({
      serviceName: serviceNameParam(),
    }),
    query: documentFilteredTimeRangeQuery(),
  });
});

export const errorsApplicationTabRouteParams = lazySchema(() =>
  documentFilteredApplicationTabRouteParams.extend({ query: errorsTimeRangeQuery() })
);

/** The params of the Journeys tab's anchor picker: the filters but those on a page. */
/** The params of the route that lists the attributes an application sets on its sessions. */
export const attributesApplicationTabRouteParams = lazySchema(() =>
  filteredApplicationTabRouteParams.extend({ query: attributesTimeRangeQuery() })
);

export const journeyStepsApplicationTabRouteParams = lazySchema(() =>
  filteredApplicationTabRouteParams.extend({ query: journeyStepsTimeRangeQuery() })
);

/** The params of the step suggestions route: the anchor picker's and how many of each kind. */
export const stepSuggestionsApplicationTabRouteParams = lazySchema(() =>
  filteredApplicationTabRouteParams.extend({ query: stepSuggestionsTimeRangeQuery() })
);

/** The params of the Journeys tab's route: the anchor picker's and the journey's settings. */
export const journeyApplicationTabRouteParams = lazySchema(() =>
  filteredApplicationTabRouteParams.extend({ query: journeyTimeRangeQuery() })
);

/** The params of the route of one node of a journey: the journey's and the node's. */
export const journeyStepApplicationTabRouteParams = lazySchema(() =>
  filteredApplicationTabRouteParams.extend({ query: journeyStepTimeRangeQuery() })
);

/**
 * The search params of a tab's route, the ISO range as epoch milliseconds, and the current user's
 * client, whose searches stop when the request is aborted.
 */
export const toApplicationSearch = async ({
  params: {
    path: { serviceName },
    query: { start, end, environment, filters, kuery },
  },
  context,
  logger,
  request,
}: Pick<DigitalExperienceRouteHandlerResources, 'context' | 'logger'> & {
  params: z.infer<typeof filteredApplicationTabRouteParams>;
  request: Pick<KibanaRequest, 'events'>;
}): Promise<ApplicationSearch> => {
  const { elasticsearch } = await context.core;
  const indices = await getIndices(context.core, logger);
  return {
    indices,
    serviceName,
    start: Date.parse(start),
    end: Date.parse(end),
    environment,
    filters: readOverviewFilters(filters),
    kuery: kueryToQuery(kuery),
    esClient: createDigitalExperienceTracedEsClient({
      client: elasticsearch.client.asCurrentUser,
      logger,
      abortSignal: getRequestAbortedSignal(request.events.aborted$),
    }),
  };
};

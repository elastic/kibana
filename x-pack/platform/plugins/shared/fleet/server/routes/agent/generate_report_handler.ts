/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { TypeOf } from '@kbn/config-schema';
import {
  type DataViewSpec,
  SortDirection,
  type EsQuerySortValue,
  type SerializedSearchSourceFields,
} from '@kbn/data-plugin/common';
import { escapeQuotes, toElasticsearchQuery } from '@kbn/es-query';
import type { ReportingStart } from '@kbn/reporting-plugin/server';

import { AGENT_API_ROUTES, getSortConfig } from '../../../common';
import type { FleetRequestHandler, PostGenerateAgentsReportRequestSchema } from '../../types';
import { appContextService } from '../../services/app_context';
import { buildAgentStatusRuntimeField } from '../../services/agents/build_status_runtime_field';
import { FleetError } from '../../errors';
import { _joinAgentFilters, getSpaceAwarenessFilterForAgents } from '../../services/agents/crud';
import { isSpaceAwarenessEnabled } from '../../services/spaces/helpers';

type HandleResponseFunc = Parameters<ReportingStart['handleGenerateSystemReportRequest']>[2];

export const generateReportHandler: FleetRequestHandler<
  Record<string, string>,
  null,
  TypeOf<typeof PostGenerateAgentsReportRequestSchema.body>
> = async (context, request, response) => {
  const { agents, fields, timezone, sort } = request.body;
  const fleetContext = await context.fleet;
  const spaceId = fleetContext.spaceId;
  const logger = appContextService.getLogger();

  // The status script and its params are part of the report job payload, which Reporting returns in
  // the job metadata. Only include the inactivity timeouts of the policies in the user's space (the
  // agents of the report are filtered on the same space), not the ones of other spaces.
  const runtimeFieldsResult = await buildAgentStatusRuntimeField(undefined, undefined, {
    spaceId: (await isSpaceAwarenessEnabled()) ? spaceId : undefined,
  });
  const statusScript = runtimeFieldsResult.status.script;

  const reporting = appContextService.getReportingStart();
  if (!reporting) {
    throw new FleetError('Report generation is not available');
  }

  if (Array.isArray(agents) && agents.length === 0) {
    throw new FleetError('At least one agent id must be provided');
  }

  const reportParams = await getReportParams(agents, fields, statusScript, spaceId, timezone, sort);
  const handleResponse: HandleResponseFunc = async (result, err?) => {
    if (err) {
      throw err;
    }

    if (!result) {
      throw new FleetError('Report generation encountered an unknown error');
    }

    return response.ok({
      body: {
        url: result.downloadUrl,
      },
    });
  };

  try {
    return await reporting.handleGenerateSystemReportRequest(
      AGENT_API_ROUTES.GENERATE_REPORT_PATTERN,
      {
        request,
        response,
        context,
        reportParams,
      },
      handleResponse
    );
  } catch (error) {
    logger.error(`Failed to generate report: ${error.message}`);
    throw new FleetError(`Failed to generate report: ${error.message}`);
  }
};

const VERSION_FIELD = 'local_metadata.elastic.agent.version';
const HOSTNAME_FIELD = 'local_metadata.host.hostname';

export const getSortFieldForAPI = (field: string): string => {
  if ([VERSION_FIELD, HOSTNAME_FIELD].includes(field)) {
    return `${field}.keyword`;
  }
  return field;
};

const getReportParams = async (
  agents: string[] | string,
  fields: string[],
  statusScript: Awaited<ReturnType<typeof buildAgentStatusRuntimeField>>['status']['script'],
  spaceId: string,
  timezone?: string,
  sortOptions?: { field?: string; direction?: string }
) => {
  const index: DataViewSpec = {
    title: '.fleet-agents',
    allowHidden: true,
    runtimeFieldMap: {
      status: {
        type: 'keyword',
        // The data view runtime field type only declares `script.source`, but the whole script object
        // is sent as-is in the search request `runtime_mappings`. The `params` are required: the status
        // script reads the inactivity cutoffs from them.
        script: statusScript as unknown as { source: string },
      },
    },
  };

  const spaceFilter = await getSpaceAwarenessFilterForAgents(spaceId);
  // Quote and escape each agent id so KQL metacharacters in the id value are treated as
  // literal data and cannot break out of the agent.id(...) expression.
  const agentsQuery = Array.isArray(agents)
    ? `agent.id:(${agents.map((id) => `"${escapeQuotes(id)}"`).join(' or ')})`
    : agents;
  // _joinAgentFilters parses each filter into its own AST and combines them with an explicit
  // `and` node. This prevents a user-supplied OR from escaping the namespace predicate
  // through KQL operator precedence (AND binds tighter than OR).
  const kueryNode = _joinAgentFilters([...spaceFilter, agentsQuery]);
  if (!kueryNode) {
    throw new FleetError('Unable to build report filter');
  }

  const sortField = getSortFieldForAPI(sortOptions?.field ?? 'enrolled_at');
  const sortOrder = (sortOptions?.direction as SortDirection) ?? SortDirection.desc;

  const sort = getSortConfig(sortField, sortOrder) as EsQuerySortValue[];

  const filterQueryDsl = toElasticsearchQuery(kueryNode);
  const searchSource: SerializedSearchSourceFields = {
    query: {
      query: '',
      language: 'kuery',
    },
    filter: [
      {
        meta: {
          index: 'fleet-agents',
          params: {},
        },
        query: filterQueryDsl,
      },
    ],
    fields,
    index,
    sort,
  };

  return {
    title: 'Agent List',
    searchSource,
    timezone,
  };
};

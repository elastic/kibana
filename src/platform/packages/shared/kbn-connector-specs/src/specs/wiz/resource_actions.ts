/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { OperationTypeNode, parse } from 'graphql';
import type { ConnectorSpec } from '../../connector_spec';
import { postGraphQl, toError, wizRequest } from './client';
import {
  COPY_RESOURCE_TO_FORENSICS,
  GET_PROJECT_TEAM,
  GET_RESOURCE,
  LIST_CONFIGURATION_FINDINGS,
  LIST_VULNERABILITY_FINDINGS,
  RESCAN_RESOURCE,
  SEARCH_RESOURCES,
} from './queries';
import type {
  ListConfigurationFindingsInput,
  ListVulnerabilityFindingsInput,
  ProjectIdInput,
  RescanResourceInput,
  ResourceIdInput,
  RunGraphQLQueryInput,
  SearchResourcesInput,
} from './types';
import {
  ListConfigurationFindingsInputSchema,
  ListVulnerabilityFindingsInputSchema,
  ProjectIdInputSchema,
  RescanResourceInputSchema,
  ResourceIdInputSchema,
  RunGraphQLQueryInputSchema,
  SearchResourcesInputSchema,
} from './types';

const equals = (value: string | undefined) => (value ? { equals: [value] } : undefined);

export const resourceActions: ConnectorSpec['actions'] = {
  getResource: {
    isTool: true,
    scope: 'read',
    description:
      'Get one cloud resource by its Wiz resource id (the id field of a searchResources result), with its type, cloud account, region, tags, projects and, for virtual machines, IP addresses. For the affected resource of an issue, try searchResources with entitySnapshot.providerId as providerUniqueId, or with entitySnapshot.externalId as externalId, then pass the returned id.',
    input: ResourceIdInputSchema,
    handler: async (ctx, input: ResourceIdInput) => {
      const data = await wizRequest<{ cloudResourceV2: unknown }>(
        ctx,
        'getResource',
        GET_RESOURCE,
        { id: input.resourceId }
      );
      return data.cloudResourceV2;
    },
  },

  searchResources: {
    isTool: true,
    scope: 'read',
    description:
      'Find cloud resources by name (search), exact cloud provider id such as an ARN (providerUniqueId) or exact external id such as an instance id (externalId). There is no IP address filter. Returns nodes[] with id (for getResource) and graphEntity.id (the resourceId filter of listIssues), plus pageInfo; page with first and after.',
    input: SearchResourcesInputSchema,
    handler: async (ctx, input: SearchResourcesInput) => {
      const { search, providerUniqueId, externalId, types, first, after } = input;
      const data = await wizRequest<{ cloudResourcesV2: unknown }>(
        ctx,
        'searchResources',
        SEARCH_RESOURCES,
        {
          filterBy: {
            search,
            providerUniqueId: equals(providerUniqueId),
            externalId: equals(externalId),
            type: types ? { equals: types } : undefined,
          },
          first,
          after,
        }
      );
      return data.cloudResourcesV2;
    },
  },

  listVulnerabilityFindings: {
    isTool: true,
    scope: 'read',
    description:
      'List Wiz vulnerability findings, filtered by severity, status or resource. All filters are optional. Returns nodes[] with the vulnerability name, severity, score, exploit flags, fixed version, remediation and affected asset, plus pageInfo; page with first and after.',
    input: ListVulnerabilityFindingsInputSchema,
    handler: async (ctx, input: ListVulnerabilityFindingsInput) => {
      const { severity, status, resourceId, first, after } = input;
      const data = await wizRequest<{ vulnerabilityFindings: unknown }>(
        ctx,
        'listVulnerabilityFindings',
        LIST_VULNERABILITY_FINDINGS,
        { filterBy: { severity, status, assetIdV2: equals(resourceId) }, first, after }
      );
      return data.vulnerabilityFindings;
    },
  },

  listConfigurationFindings: {
    isTool: true,
    scope: 'read',
    description:
      'List Wiz cloud configuration findings, filtered by severity, status, check result (PASS, FAIL, ERROR, NOT_ASSESSED) or resource. All filters are optional. Returns nodes[] with the rule, its remediation instructions and the checked resource, plus pageInfo; page with first and after.',
    input: ListConfigurationFindingsInputSchema,
    handler: async (ctx, input: ListConfigurationFindingsInput) => {
      const { severity, status, result, resourceId, first, after } = input;
      const data = await wizRequest<{ configurationFindings: unknown }>(
        ctx,
        'listConfigurationFindings',
        LIST_CONFIGURATION_FINDINGS,
        {
          filterBy: {
            severity,
            status,
            result,
            resource: resourceId ? { id: [resourceId] } : undefined,
          },
          first,
          after,
        }
      );
      return data.configurationFindings;
    },
  },

  runGraphQLQuery: {
    isTool: false,
    scope: 'read',
    description:
      'Run a GraphQL query of your own against the Wiz API, for data the other actions do not cover. Only query operations run; mutations and subscriptions are refused. Returns data and, when Wiz reports problems next to data, errors[]. The response size depends on the query: ask for small pages.',
    input: RunGraphQLQueryInputSchema,
    handler: async (ctx, input: RunGraphQLQueryInput) => {
      const { definitions } = parse(input.query);
      if (
        definitions.some(
          (definition) =>
            definition.kind === 'OperationDefinition' &&
            definition.operation !== OperationTypeNode.QUERY
        )
      ) {
        throw new Error('runGraphQLQuery: only query operations are allowed');
      }
      const { data, errors } = await postGraphQl(ctx, input.query, input.variables);
      if (errors?.length && !data) {
        throw toError('runGraphQLQuery', errors);
      }
      return errors?.length ? { data, errors } : { data };
    },
  },

  rescanResource: {
    isTool: false,
    scope: 'write',
    description:
      'Request an on-demand Wiz scan of a virtual machine or disk. Changes data in Wiz. It queues the scan and does not report its result. Wiz may refuse the request for a service account, and its error is returned. Returns systemActivityId.',
    input: RescanResourceInputSchema,
    handler: async (ctx, input: RescanResourceInput) => {
      const data = await wizRequest<{ requestConnectorEntityScan: unknown }>(
        ctx,
        'rescanResource',
        RESCAN_RESOURCE,
        { input: { id: input.resourceId, type: input.type } }
      );
      return data.requestConnectorEntityScan;
    },
  },

  copyResourceToForensics: {
    isTool: false,
    scope: 'destroy',
    description:
      'Copy a resource, as a volume snapshot, to the forensics account configured in Wiz. Guarded action: it moves data into another cloud account and can add cloud cost. The destination comes from the Wiz settings and cannot be chosen here. It queues the copy and does not report its result; the connector cannot undo it. Returns systemActivityGroupId.',
    input: ResourceIdInputSchema,
    handler: async (ctx, input: ResourceIdInput) => {
      const data = await wizRequest<{ copyResourceForensicsToExternalAccount: unknown }>(
        ctx,
        'copyResourceToForensics',
        COPY_RESOURCE_TO_FORENSICS,
        { input: { id: input.resourceId } }
      );
      return data.copyResourceForensicsToExternalAccount;
    },
  },

  getProjectTeam: {
    isTool: true,
    scope: 'read',
    description:
      'Get the team of a Wiz project by project id: the project owners and security champions with name and email, and the business unit. Use projects[].id from an issue to find who should handle it.',
    input: ProjectIdInputSchema,
    handler: async (ctx, input: ProjectIdInput) =>
      wizRequest(ctx, 'getProjectTeam', GET_PROJECT_TEAM, { id: input.projectId }),
  },
};

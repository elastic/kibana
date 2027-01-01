/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { scRequest, toPage, type ScPage } from './client';
import {
  AcceptRiskInputSchema,
  ApplyAcceptRiskRulesInputSchema,
  type ApplyAcceptRiskRulesInput,
  DEFAULT_ACCEPT_RISK_EXPIRES,
  DEFAULT_ACCEPT_RISK_PORT,
  DEFAULT_ACCEPT_RISK_PROTOCOL,
  DEFAULT_LIST_LIMIT,
  DEFAULT_START_OFFSET,
  DeleteAcceptRiskRuleInputSchema,
  ListAcceptRiskRulesInputSchema,
  type AcceptRiskInput,
  type DeleteAcceptRiskRuleInput,
  type ListAcceptRiskRulesInput,
} from './types';

const RULE_FIELDS =
  'id,repository,organization,user,plugin,hostType,hostValue,port,protocol,expires,status,comments,createdTime,modifiedTime';

export const acceptRiskActions: ConnectorSpec['actions'] = {
  // Hides findings from the default views, so it is left to a person or a workflow.
  acceptRisk: {
    isTool: false,
    scope: 'write',
    description:
      'Create an accept-risk rule for one plugin on one repository, for all hosts, an asset list, IP addresses or host UUIDs, with an optional port, protocol and expiry and a required justification. Security Center applies the rule in the background, so shortly after the action returns the covered findings show as accepted risk and are left out of the default views. Returns the rule with its id; deleteAcceptRiskRule removes the rule. A repeated call is not refused: it creates another rule with a new id, so check listAcceptRiskRules first.',
    input: AcceptRiskInputSchema,
    handler: async (ctx, input: AcceptRiskInput) => {
      const created = await scRequest<Array<Record<string, unknown>>>(ctx, {
        action: 'acceptRisk',
        method: 'POST',
        path: '/acceptRiskRule',
        data: {
          repositories: [{ id: Number(input.repositoryId) }],
          plugin: { id: Number(input.pluginId) },
          hostType: input.hostType,
          ...(input.hostValue === undefined
            ? {}
            : {
                hostValue:
                  input.hostType === 'asset' ? { id: Number(input.hostValue) } : input.hostValue,
              }),
          port: input.port ?? DEFAULT_ACCEPT_RISK_PORT,
          protocol: input.protocol ?? DEFAULT_ACCEPT_RISK_PROTOCOL,
          comments: input.comments,
          expires: input.expires ?? DEFAULT_ACCEPT_RISK_EXPIRES,
        },
      });
      // The answer is a list with the new rule.
      return created[0];
    },
  },

  listAcceptRiskRules: {
    isTool: true,
    scope: 'read',
    description:
      'List accept-risk rules (id, repository, plugin, host type and value, port, protocol, justification, expiry, status, created and modified times), optionally only for one repository or one plugin, one page at a time. Shows which vulnerabilities are accepted and gives the rule id deleteAcceptRiskRule needs.',
    input: ListAcceptRiskRulesInputSchema,
    handler: async (ctx, input: ListAcceptRiskRulesInput) =>
      toPage(
        await scRequest<ScPage>(ctx, {
          action: 'listAcceptRiskRules',
          method: 'GET',
          path: '/acceptRiskRule',
          params: {
            paginated: 'true',
            fields: RULE_FIELDS,
            startOffset: input.startOffset ?? DEFAULT_START_OFFSET,
            endOffset:
              (input.startOffset ?? DEFAULT_START_OFFSET) + (input.limit ?? DEFAULT_LIST_LIMIT),
            ...(input.repositoryId === undefined ? {} : { repositoryIDs: input.repositoryId }),
            ...(input.pluginId === undefined ? {} : { pluginID: input.pluginId }),
          },
        })
      ),
  },

  // Removes a rule; left to a person or a workflow.
  deleteAcceptRiskRule: {
    isTool: false,
    scope: 'destroy',
    description:
      'Delete an accept-risk rule by id (from acceptRisk or listAcceptRiskRules). The findings it covered stay accepted until the accept-risk rules of its repository are applied again: run applyAcceptRiskRules with the rule repository id (listAcceptRiskRules shows it) after the delete.',
    input: DeleteAcceptRiskRuleInputSchema,
    handler: async (ctx, input: DeleteAcceptRiskRuleInput) => {
      await scRequest(ctx, {
        action: 'deleteAcceptRiskRule',
        method: 'DELETE',
        path: `/acceptRiskRule/${encodeURIComponent(input.ruleId)}`,
      });
      return { ruleId: input.ruleId };
    },
  },

  // Changes which findings count as accepted; left to a person or a workflow.
  applyAcceptRiskRules: {
    isTool: false,
    scope: 'write',
    description:
      'Request that Security Center applies the accept-risk rules of one repository again, so the findings of a deleted rule show as open. Returns requested: true once the request is accepted; the rules are applied in the background, so the findings reopen shortly after the action returns. Run it after deleteAcceptRiskRule. acceptRisk does not need it: Security Center applies a new rule by itself.',
    input: ApplyAcceptRiskRulesInputSchema,
    handler: async (ctx, input: ApplyAcceptRiskRulesInput) => {
      await scRequest(ctx, {
        action: 'applyAcceptRiskRules',
        method: 'POST',
        path: '/acceptRiskRule/apply',
        data: { repository: { id: Number(input.repositoryId) } },
      });
      // The answer is empty: the request is accepted, the rules are applied later.
      return { requested: true, repositoryId: input.repositoryId };
    },
  },
};

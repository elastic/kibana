/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  configRequest,
  deleteNode,
  entryXpath,
  getEntry,
  listEntries,
  listWindow,
  membersXml,
  panosRequest,
  rulesXpath,
  writeResult,
  xmlEscape,
} from './client';
import { NOT_POSSIBLE_CODE, RULE_ACTIONS, RULE_LIST_FIELDS } from './constants';
import {
  BlockApplicationInputSchema,
  CreateRuleInputSchema,
  CustomBlockRuleInputSchema,
  EditRuleInputSchema,
  ListRulesInputSchema,
  MoveRuleInputSchema,
  RuleByNameInputSchema,
} from './rule_types';
import type {
  BlockApplicationInput,
  CreateRuleInput,
  CustomBlockRuleInput,
  EditRuleInput,
  ListRulesInput,
  MoveRuleInput,
  RuleByNameInput,
} from './rule_types';

interface RuleMatch {
  from?: string[];
  to?: string[];
  source?: string[];
  destination?: string[];
  application?: string[];
  service?: string[];
  category?: string[];
  action: string;
  description?: string;
  disabled?: boolean;
}

const orDefault = (values: string[] | undefined, fallback: string): string[] =>
  values && values.length > 0 ? values : [fallback];

/** The element of a security rule; unset match fields are any (service application-default). */
export const ruleElement = (rule: RuleMatch): string =>
  membersXml('from', orDefault(rule.from, 'any')) +
  membersXml('to', orDefault(rule.to, 'any')) +
  membersXml('source', orDefault(rule.source, 'any')) +
  membersXml('destination', orDefault(rule.destination, 'any')) +
  membersXml('source-user', ['any']) +
  membersXml('application', orDefault(rule.application, 'any')) +
  membersXml('service', orDefault(rule.service, 'application-default')) +
  membersXml('category', orDefault(rule.category, 'any')) +
  `<action>${xmlEscape(rule.action)}</action>` +
  (rule.description ? `<description>${xmlEscape(rule.description)}</description>` : '') +
  (rule.disabled ? '<disabled>yes</disabled>' : '');

/**
 * Writes a whole rule. A set would merge the member lists into an existing rule of that name, so
 * the rule is read first: an existing rule is replaced with an edit of its entry, a new one is set.
 */
const putRule = async (
  ctx: ActionContext,
  action: string,
  xpath: string,
  name: string,
  element: string
) => {
  if ((await getEntry(ctx, action, xpath)) === undefined) {
    return configRequest(ctx, action, 'set', { xpath, element });
  }
  return configRequest(ctx, action, 'edit', {
    xpath,
    element: `<entry name="${xmlEscape(name)}">${element}</entry>`,
  });
};

/** The element editRule sends for one field, after checking the value fits the field. */
const editElement = (input: EditRuleInput): string => {
  const { field, value } = input;
  if ((RULE_LIST_FIELDS as readonly string[]).includes(field)) return membersXml(field, value);
  if (value.length !== 1) {
    throw new Error(`editRule: ${field} takes exactly one value; no request was sent.`);
  }
  const [single] = value;
  if (field === 'disabled' && single !== 'yes' && single !== 'no') {
    throw new Error('editRule: disabled takes yes or no; no request was sent.');
  }
  if (field === 'action' && !(RULE_ACTIONS as readonly string[]).includes(single)) {
    throw new Error(
      `editRule: action takes one of ${RULE_ACTIONS.join(', ')}; no request was sent.`
    );
  }
  return `<${field}>${xmlEscape(single)}</${field}>`;
};

export const ruleActions: ConnectorSpec['actions'] = {
  createRule: {
    isTool: false,
    scope: 'destroy',
    description:
      'Create a security rule in the candidate configuration (Panorama: pre or post rulebase; firewall: the vsys rulebase). Unset match fields are any (service application-default). A rule with the same name is replaced. New rules land at the bottom: use moveRule to place a deny higher. Takes effect after commit.',
    input: CreateRuleInputSchema,
    handler: async (ctx, input: CreateRuleInput) => {
      const response = await putRule(
        ctx,
        'createRule',
        entryXpath(rulesXpath(ctx, 'createRule', input.rulebase), input.name),
        input.name,
        ruleElement({
          from: input.fromZones,
          to: input.toZones,
          source: input.sources,
          destination: input.destinations,
          application: input.applications,
          service: input.services,
          category: input.urlCategories,
          action: input.action,
          description: input.description,
          disabled: input.disabled,
        })
      );
      return { ...writeResult(response), name: input.name };
    },
  },

  customBlockRule: {
    isTool: false,
    scope: 'destroy',
    description:
      'Create a deny rule for a source block group or list, a destination block group or list and/or a custom URL category (everything else any), placed at the top (default) or bottom. Takes effect after commit.',
    input: CustomBlockRuleInputSchema,
    handler: async (ctx, input: CustomBlockRuleInput) => {
      if (!input.sourceGroup && !input.destinationGroup && !input.urlCategory) {
        throw new Error(
          'customBlockRule needs sourceGroup, destinationGroup or urlCategory (at least one); no request was sent.'
        );
      }
      const xpath = entryXpath(rulesXpath(ctx, 'customBlockRule', input.rulebase), input.name);
      const position = input.position ?? 'top';
      const created = await configRequest(ctx, 'customBlockRule', 'set', {
        xpath,
        element: ruleElement({
          source: input.sourceGroup ? [input.sourceGroup] : undefined,
          destination: input.destinationGroup ? [input.destinationGroup] : undefined,
          category: input.urlCategory ? [input.urlCategory] : undefined,
          action: 'deny',
        }),
      });
      if (position === 'bottom') return { ...writeResult(created), name: input.name, position };
      try {
        const moved = await configRequest(ctx, 'customBlockRule', 'move', { xpath, where: 'top' });
        return { ...writeResult(moved), name: input.name, position };
      } catch (error) {
        throw new Error(
          `customBlockRule created the rule ${input.name} but did not move it to the top: ${
            (error as Error).message
          }`
        );
      }
    },
  },

  editRule: {
    isTool: false,
    scope: 'destroy',
    description:
      'Edit one field of an existing security rule in the candidate configuration: disabled, action, description, source, destination, application, service, category, from or to. A list field is replaced by value. Reads the rule first and fails without a change when it does not exist. Takes effect after commit.',
    input: EditRuleInputSchema,
    handler: async (ctx, input: EditRuleInput) => {
      const element = editElement(input);
      const ruleXpath = entryXpath(rulesXpath(ctx, 'editRule', input.rulebase), input.name);
      // An edit below a missing rule would start a new rule entry, so the rule is read first.
      if ((await getEntry(ctx, 'editRule', ruleXpath)) === undefined) {
        throw new Error(
          `editRule: the security rule ${input.name} does not exist in this rulebase; no change was sent.`
        );
      }
      const response = await configRequest(ctx, 'editRule', 'edit', {
        xpath: `${ruleXpath}/${input.field}`,
        element,
      });
      return writeResult(response);
    },
  },

  deleteRule: {
    isTool: false,
    scope: 'destroy',
    description:
      'Delete a security rule from the candidate configuration (Panorama: pre or post rulebase). Returns outcome deleted or notFound. Takes effect after commit.',
    input: RuleByNameInputSchema,
    handler: async (ctx, input: RuleByNameInput) =>
      deleteNode(
        ctx,
        'deleteRule',
        entryXpath(rulesXpath(ctx, 'deleteRule', input.rulebase), input.name)
      ),
  },

  moveRule: {
    isTool: false,
    scope: 'destroy',
    description:
      'Move a security rule in the candidate configuration: top, bottom, or before or after destinationRule. A rule already in place is reported with the device message. Takes effect after commit.',
    input: MoveRuleInputSchema,
    handler: async (ctx, input: MoveRuleInput) => {
      const relative = input.where === 'before' || input.where === 'after';
      if (relative !== (input.destinationRule !== undefined)) {
        throw new Error(
          'moveRule: destinationRule is required for before and after and not allowed for top and bottom; no request was sent.'
        );
      }
      const response = await panosRequest(ctx, {
        action: 'moveRule',
        query: { type: 'config', action: 'move' },
        form: {
          xpath: entryXpath(rulesXpath(ctx, 'moveRule', input.rulebase), input.name),
          where: input.where,
          dst: input.destinationRule,
        },
        acceptCodes: [NOT_POSSIBLE_CODE],
      });
      return writeResult(response);
    },
  },

  listRules: {
    isTool: true,
    scope: 'read',
    description:
      'List the security rules of the rulebase (candidate configuration) in evaluation order (firewall: the vsys rulebase; Panorama: pre or post). Returns total, truncated and entry[]: at most limit entries (default 25) from offset.',
    input: ListRulesInputSchema,
    handler: async (ctx, input: ListRulesInput) =>
      listWindow(
        await listEntries(ctx, 'listRules', rulesXpath(ctx, 'listRules', input.rulebase), 'rules'),
        input
      ),
  },

  getRule: {
    isTool: true,
    scope: 'read',
    description:
      'Get one security rule (candidate configuration) by name. Returns entry, or no entry when it does not exist.',
    input: RuleByNameInputSchema,
    handler: async (ctx, input: RuleByNameInput) => {
      const entry = await getEntry(
        ctx,
        'getRule',
        entryXpath(rulesXpath(ctx, 'getRule', input.rulebase), input.name)
      );
      return entry ? { entry } : {};
    },
  },

  blockApplication: {
    isTool: false,
    scope: 'destroy',
    description:
      'Create a deny rule (candidate configuration) for one App-ID application, everything else any, placed at the bottom like createRule. A rule with the same name is replaced. Takes effect after commit.',
    input: BlockApplicationInputSchema,
    handler: async (ctx, input: BlockApplicationInput) => {
      const response = await putRule(
        ctx,
        'blockApplication',
        entryXpath(rulesXpath(ctx, 'blockApplication', input.rulebase), input.name),
        input.name,
        ruleElement({ application: [input.application], action: 'deny' })
      );
      return { ...writeResult(response), name: input.name };
    },
  },
};

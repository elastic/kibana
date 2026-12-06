/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  MAX_ITEMS,
  MAX_TEXT,
  RULE_ACTIONS,
  RULE_LIST_FIELDS,
  RULE_SCALAR_FIELDS,
} from './constants';
import {
  listWindowFields,
  nameField,
  nameListField,
  optionalNameField,
  rulebaseField,
  textField,
} from './types';

const ruleName = (what = 'Security rule name') => nameField(what);

export const CreateRuleInputSchema = lazySchema(() =>
  z
    .object({
      name: ruleName(),
      rulebase: rulebaseField(),
      fromZones: nameListField('Source zones; default any').optional(),
      toZones: nameListField('Destination zones; default any').optional(),
      sources: nameListField(
        'Source addresses, groups or external dynamic lists; default any'
      ).optional(),
      destinations: nameListField(
        'Destination addresses, groups or external dynamic lists; default any'
      ).optional(),
      applications: nameListField('Applications; default any').optional(),
      services: nameListField('Services; default application-default').optional(),
      urlCategories: nameListField('URL categories; default any').optional(),
      action: z.enum(RULE_ACTIONS).describe('Rule action, for example deny'),
      description: textField('Description'),
      disabled: z.boolean().optional().describe('true: create the rule disabled'),
    })
    .strict()
);
export type CreateRuleInput = z.infer<typeof CreateRuleInputSchema>;

export const CustomBlockRuleInputSchema = lazySchema(() =>
  z
    .object({
      name: ruleName(),
      rulebase: rulebaseField(),
      sourceGroup: optionalNameField(
        'Block address group or external dynamic list matched as source'
      ),
      destinationGroup: optionalNameField(
        'Block address group or external dynamic list matched as destination'
      ),
      urlCategory: optionalNameField('Custom URL category to deny'),
      position: z
        .enum(['top', 'bottom'])
        .optional()
        .describe('Where to place the rule: top (default) or bottom'),
    })
    .strict()
);
export type CustomBlockRuleInput = z.infer<typeof CustomBlockRuleInputSchema>;

export const EditRuleInputSchema = lazySchema(() =>
  z
    .object({
      name: ruleName(),
      rulebase: rulebaseField(),
      field: z
        .enum([...RULE_SCALAR_FIELDS, ...RULE_LIST_FIELDS])
        .describe(
          'Rule field to change: disabled, action, description, source, destination, application, service, category, from or to'
        ),
      value: z
        .array(z.string().min(1).max(MAX_TEXT))
        .min(1)
        .max(MAX_ITEMS)
        .describe(
          'New value(s): list fields take every item and replace the list; disabled takes ["yes"] or ["no"]; action one rule action; description one text'
        ),
    })
    .strict()
);
export type EditRuleInput = z.infer<typeof EditRuleInputSchema>;

export const RuleByNameInputSchema = lazySchema(() =>
  z
    .object({
      name: ruleName(),
      rulebase: rulebaseField(),
    })
    .strict()
);
export type RuleByNameInput = z.infer<typeof RuleByNameInputSchema>;

export const MoveRuleInputSchema = lazySchema(() =>
  z
    .object({
      name: ruleName('Rule to move'),
      rulebase: rulebaseField(),
      where: z.enum(['top', 'bottom', 'before', 'after']).describe('Position'),
      destinationRule: optionalNameField(
        'Reference rule name: required for before and after, refused for top and bottom'
      ),
    })
    .strict()
);
export type MoveRuleInput = z.infer<typeof MoveRuleInputSchema>;

export const ListRulesInputSchema = lazySchema(() =>
  z
    .object({
      rulebase: rulebaseField(),
      ...listWindowFields(),
    })
    .strict()
);
export type ListRulesInput = z.infer<typeof ListRulesInputSchema>;

export const BlockApplicationInputSchema = lazySchema(() =>
  z
    .object({
      name: ruleName(),
      rulebase: rulebaseField(),
      application: nameField(
        'App-ID application name, for example bittorrent (see listApplications)'
      ),
    })
    .strict()
);
export type BlockApplicationInput = z.infer<typeof BlockApplicationInputSchema>;

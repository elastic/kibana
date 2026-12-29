/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { ALERT_SEVERITY_VALUES } from '@kbn/rule-data-utils';
import { SEVERITY_OPTIONS, severitySchema } from '@kbn/significant-events-schema';
import { presetScheduleSchema } from '../../../common/automation_schedule';
import {
  MAX_ACTION_GROUPS,
  MAX_ALERT_SOURCES,
  MAX_ALERT_SOURCE_LENGTH,
  MAX_MESSAGE_FILTER_LENGTH,
  MAX_RULE_NAMES,
  MAX_RULE_TYPE_IDS,
} from '../../../common/automation_limits';

export const triggerRowSchema = lazySchema(() =>
  z.union([
    z.object({
      kind: z.literal('alert'),
      ruleNamePattern: z.string().max(1000).optional(),
      ruleNames: z.array(z.string().max(1000)).max(MAX_RULE_NAMES).optional(),
      ruleNameMatchMode: z.enum(['substring', 'regex']).optional(),
      alertStatus: z.enum(['active', 'inactive', 'any']).optional(),
      tags: z.array(z.string().max(500)).optional(),
      severities: z
        .array(z.enum(ALERT_SEVERITY_VALUES))
        .max(ALERT_SEVERITY_VALUES.length)
        .optional(),
      alertSources: z
        .array(z.string().trim().min(1).max(MAX_ALERT_SOURCE_LENGTH))
        .max(MAX_ALERT_SOURCES)
        .optional(),
      alertSourceMode: z.enum(['include', 'exclude']).optional(),
      ruleTypeIds: z.array(z.string().trim().min(1).max(500)).max(MAX_RULE_TYPE_IDS).optional(),
      actionGroups: z.array(z.string().trim().min(1).max(500)).max(MAX_ACTION_GROUPS).optional(),
      messageFilter: z.string().max(MAX_MESSAGE_FILTER_LENGTH).optional(),
      messageFilterMatchMode: z.enum(['substring', 'regex']).optional(),
    }),
    z.object({
      kind: z.literal('significant_event'),
      severities: z.array(severitySchema).max(SEVERITY_OPTIONS.length).optional(),
    }),
    presetScheduleSchema.and(
      z.object({
        kind: z.literal('schedule'),
      })
    ),
    z
      .object({
        kind: z.literal('slack'),
        event: z.enum(['message']),
        channels: z.array(z.string().max(500)).max(100).optional(),
        users: z.array(z.string().max(500)).max(100).optional(),
        bots: z.array(z.string().max(500)).max(100).optional(),
        messageFilter: z.string().max(MAX_MESSAGE_FILTER_LENGTH).optional(),
        messageFilterMatchMode: z.enum(['substring', 'regex']).optional(),
      })
      .refine(
        ({ channels, users, bots, messageFilter, messageFilterMatchMode }) =>
          [
            ...(channels ?? []),
            ...(users ?? []),
            ...(bots ?? []),
            // A regex filter is checked after the run starts, so it cannot narrow the trigger.
            ...(messageFilterMatchMode === 'regex' ? [] : [messageFilter ?? '']),
          ].some((value) => value.trim() !== ''),
        { message: 'A Slack trigger needs at least one of channels, users, bots or messageFilter' }
      ),
  ])
);

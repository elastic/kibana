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
  DEFAULT_APPLICATIONS,
  MAX_APPLICATIONS,
  MAX_NAME,
  MAX_NLOGS,
  MAX_SKIP,
  MAX_TEXT,
} from './constants';
import {
  ipField,
  jobIdField,
  listWindowFields,
  nameListField,
  optionalNameField,
  textField,
} from './types';

export const CommitInputSchema = lazySchema(() =>
  z
    .object({
      description: textField('Commit description'),
      force: z.boolean().optional().describe('true: force the commit'),
      admins: nameListField(
        'Partial commit: only these administrators\' changes, for example ["admin"]'
      ).optional(),
    })
    .strict()
);
export type CommitInput = z.infer<typeof CommitInputSchema>;

export const JobStatusInputSchema = lazySchema(() =>
  z
    .object({
      jobId: jobIdField('Job id returned by the start action (digits), for example 42'),
    })
    .strict()
);
export type JobStatusInput = z.infer<typeof JobStatusInputSchema>;

export const PushToDeviceGroupInputSchema = lazySchema(() =>
  z
    .object({
      deviceGroup: optionalNameField('Device group; default the device group of the connection'),
      includeTemplate: z
        .boolean()
        .optional()
        .describe('Push the template of the connection too; default true when one is set'),
      description: textField('Push description'),
      serials: nameListField('Only these managed firewalls (serial numbers)').optional(),
      validateOnly: z.boolean().optional().describe('true: validate the push without applying it'),
    })
    .strict()
);
export type PushToDeviceGroupInput = z.infer<typeof PushToDeviceGroupInputSchema>;

const optionalText = (what: string) =>
  z.string().trim().min(1).max(MAX_NAME).optional().describe(what);

export const SecurityPolicyMatchInputSchema = lazySchema(() =>
  z
    .object({
      source: ipField('Source IPv4 or IPv6 address'),
      destination: ipField('Destination IPv4 or IPv6 address'),
      protocol: z.int().min(1).max(255).describe('IP protocol number: 6 TCP, 17 UDP'),
      destinationPort: z.int().min(1).max(65535).describe('Destination port, for example 443'),
      application: optionalText('App-ID application, for example ssl'),
      category: optionalText('URL category'),
      sourceUser: optionalText('Source user'),
      fromZone: optionalText('Source zone'),
      toZone: optionalText('Destination zone'),
      showAll: z
        .boolean()
        .optional()
        .describe('true: return every matching rule up to the first allow'),
    })
    .strict()
);
export type SecurityPolicyMatchInput = z.infer<typeof SecurityPolicyMatchInputSchema>;

export const ListApplicationsInputSchema = lazySchema(() =>
  z
    .object({
      name: optionalNameField(
        'Application name, for example bittorrent. Recommended: the full list has thousands of entries'
      ),
      ...listWindowFields(MAX_APPLICATIONS, DEFAULT_APPLICATIONS),
    })
    .strict()
);
export type ListApplicationsInput = z.infer<typeof ListApplicationsInputSchema>;

export const QueryTrafficLogsInputSchema = lazySchema(() =>
  z
    .object({
      query: z
        .string()
        .trim()
        .min(1)
        .max(MAX_TEXT)
        .optional()
        .describe('PAN-OS log filter, for example (addr.src in 192.0.2.10)'),
      nlogs: z.int().min(1).max(MAX_NLOGS).optional().describe('Logs to return, 1-50 (default 10)'),
      skip: z
        .int()
        .min(0)
        .max(MAX_SKIP)
        .optional()
        .describe('Logs to skip, for the next batch (default 0)'),
      dir: z
        .enum(['backward', 'forward'])
        .optional()
        .describe('backward (default, newest first) or forward'),
      jobId: jobIdField(
        'Job id from the first call: read the job instead of starting a query (send no other input)'
      ).optional(),
    })
    .strict()
);
export type QueryTrafficLogsInput = z.infer<typeof QueryTrafficLogsInputSchema>;

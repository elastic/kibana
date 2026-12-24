/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { EDL_INTERVALS, EDL_TYPES, MAX_PREDEFINED_LIST, MAX_URL_ENTRY } from './constants';
import { listWindowFields, nameField, sharedField, textField } from './types';

const listTypeField = () =>
  z.enum(EDL_TYPES).describe('List type: ip, domain, url or predefined-ip');

const edlBody = () => ({
  name: nameField('External dynamic list name'),
  listType: listTypeField(),
  sourceUrl: z
    .string()
    .trim()
    .min(1)
    .max(MAX_URL_ENTRY)
    .describe(
      'ip, domain and url lists: https URL of the hosted list (at most 255 characters), for example https://lists.example.com/block.txt. predefined-ip: the name of a predefined IP list (at most 31 characters), for example panw-highrisk-ip-list'
    ),
  recurring: z
    .enum(EDL_INTERVALS)
    .optional()
    .describe('Refresh interval: five-minute or hourly (default)'),
  description: textField('Description'),
  shared: sharedField(),
});

/** sourceUrl is an https URL for ip, domain and url lists, and a predefined list name for predefined-ip. */
const edlSchema = () => {
  const httpsUrl = z.url({ protocol: /^https$/ });
  return z
    .object(edlBody())
    .strict()
    .superRefine((input, ctx) => {
      if (input.listType === 'predefined-ip') {
        if (input.sourceUrl.length > MAX_PREDEFINED_LIST || /\s|\//.test(input.sourceUrl)) {
          ctx.addIssue({
            code: 'custom',
            path: ['sourceUrl'],
            message:
              'For predefined-ip, sourceUrl is the name of a predefined IP list (at most 31 characters, no URL)',
          });
        }
      } else if (!httpsUrl.safeParse(input.sourceUrl).success) {
        ctx.addIssue({
          code: 'custom',
          path: ['sourceUrl'],
          message: 'For ip, domain and url lists, sourceUrl is an https URL',
        });
      }
    });
};

export const CreateEdlInputSchema = lazySchema(edlSchema);
export type CreateEdlInput = z.infer<typeof CreateEdlInputSchema>;

export const EditEdlInputSchema = lazySchema(edlSchema);
export type EditEdlInput = z.infer<typeof EditEdlInputSchema>;

export const EdlByNameInputSchema = lazySchema(() =>
  z
    .object({
      name: nameField('External dynamic list name'),
      shared: sharedField(),
    })
    .strict()
);
export type EdlByNameInput = z.infer<typeof EdlByNameInputSchema>;

export const EdlOpInputSchema = lazySchema(() =>
  z
    .object({
      name: nameField('External dynamic list name'),
      listType: listTypeField(),
    })
    .strict()
);
export type EdlOpInput = z.infer<typeof EdlOpInputSchema>;

export const EdlEntriesInputSchema = lazySchema(() =>
  z
    .object({
      name: nameField('External dynamic list name'),
      listType: listTypeField(),
      ...listWindowFields(),
    })
    .strict()
);
export type EdlEntriesInput = z.infer<typeof EdlEntriesInputSchema>;

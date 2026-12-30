/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { MAX_POLICY_ID } from './constants';
import { nonBlankString, vdomField } from './types';

export const BlockUrlInputSchema = lazySchema(() =>
  z
    .object({
      url: nonBlankString(255).describe(
        'URL or host pattern to block, for example bad.example.com/path. How it is matched is set by matchType.'
      ),
      urlFilterId: z
        .int()
        .min(1)
        .max(MAX_POLICY_ID)
        .optional()
        .describe(
          'Id of the URL filter table the entry is added to. Give either this or profileName. Table ids come from the listUrlFilterEntries action.'
        ),
      profileName: nonBlankString(35)
        .optional()
        .describe(
          'Name of a web filter profile. The connector reads the URL filter table bound to that profile and uses its id. Give either this or urlFilterId.'
        ),
      matchType: z
        .enum(['simple', 'regex', 'wildcard'])
        .optional()
        .describe(
          'How the pattern is matched: simple for a plain URL, regex for a regular expression, wildcard for a wildcard pattern. Defaults to simple.'
        ),
      vdom: vdomField(),
    })
    .strict()
    .refine((value) => (value.urlFilterId === undefined) !== (value.profileName === undefined), {
      message: 'Give exactly one of urlFilterId or profileName',
    })
);
export type BlockUrlInput = z.infer<typeof BlockUrlInputSchema>;

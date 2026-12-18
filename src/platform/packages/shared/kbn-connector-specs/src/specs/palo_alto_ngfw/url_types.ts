/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { MAX_URL, MAX_URL_ENTRY } from './constants';
import { nameField, sharedField } from './types';

const urlPatternField = (what: string, max: number = MAX_URL) =>
  z.string().trim().min(1).max(max).describe(what);

export const UrlListChangeInputSchema = lazySchema(() =>
  z
    .object({
      url: urlPatternField(
        'URL or domain pattern without scheme, at most 255 characters, for example example.com/path or *.example.com',
        MAX_URL_ENTRY
      ),
      categoryName: nameField('Existing custom URL category of type URL List'),
      shared: sharedField(),
    })
    .strict()
);
export type UrlListChangeInput = z.infer<typeof UrlListChangeInputSchema>;

export const GetCustomUrlCategoryInputSchema = lazySchema(() =>
  z
    .object({
      name: nameField('Custom URL category name'),
      shared: sharedField(),
    })
    .strict()
);
export type GetCustomUrlCategoryInput = z.infer<typeof GetCustomUrlCategoryInputSchema>;

export const GetUrlCategoryInputSchema = lazySchema(() =>
  z
    .object({
      url: urlPatternField('URL or domain to look up, for example www.example.com'),
    })
    .strict()
);
export type GetUrlCategoryInput = z.infer<typeof GetUrlCategoryInputSchema>;

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod';
import { PAGINATION_MAX_SIZE } from '../../constants';
import { asCodeMetaSchema } from '../meta';
import { asCodePaginationParamsSchema, asCodePaginationResponseMetaSchema } from '../pagination';
import { getAsCodeTagsSchema } from '../tags/schema';

/** Creates the shared search schema with optional descriptions for tag filters. */
export const getAsCodeSearchRequestSchema = (
  descriptions: Partial<
    Record<'tags' | 'excluded_tags', { description: string; arrayDescription: string }>
  > = {}
) =>
  z
    .object({
      ...asCodePaginationParamsSchema.shape,
      query: z.string().optional().meta({
        description:
          'Filters results by `title` and `description` using Elasticsearch [`simple_query_string`](https://www.elastic.co/docs/reference/query-languages/query-dsl/query-dsl-simple-query-string-query) syntax. Multi-word terms require all words to match.',
      }),
      tags: z
        .union([
          z.string(),
          getAsCodeTagsSchema(
            descriptions.tags?.arrayDescription ?? 'Tag IDs associated with this dashboard.',
            100
          ),
        ])
        .optional()
        .meta({
          description:
            descriptions.tags?.description ??
            'A tag ID to include. Accepts a single tag ID or multiple tag IDs. When multiple are specified, library items matching any of the tag IDs are included.',
        }),
      excluded_tags: z
        .union([
          z.string(),
          getAsCodeTagsSchema(
            descriptions.excluded_tags?.arrayDescription ??
              'Tag IDs associated with this dashboard.',
            100
          ),
        ])
        .optional()
        .meta({
          description:
            descriptions.excluded_tags?.description ??
            'A tag ID to exclude. Accepts a single tag ID or multiple tag IDs. When multiple are specified, library items matching any of the tag IDs are excluded.',
        }),
      tag_names: z
        .union([z.string(), z.array(z.string()).max(100)])
        .optional()
        .meta({
          openapi: { availability: { stability: 'stable', since: '9.6.0' } },
          description:
            'A tag name to include. Accepts a single tag name or multiple tag names. When multiple are specified, library items matching any of the tag names are included. If the same name is shared by multiple tags, items matching any of those tags are included.',
        }),
      excluded_tag_names: z
        .union([z.string(), z.array(z.string()).max(100)])
        .optional()
        .meta({
          openapi: { availability: { stability: 'stable', since: '9.6.0' } },
          description:
            'A tag name to exclude. Accepts a single tag name or multiple tag names. When multiple are specified, library items matching any of the tag names are excluded. If the same name is shared by multiple tags, items matching any of those tags are excluded.',
        }),
    })
    .strict();

export const asCodeSearchRequestSchema = getAsCodeSearchRequestSchema();

const createSearchResponseSchema = <TExtra extends z.ZodRawShape>(extraFields: TExtra) =>
  lazySchema(() =>
    z
      .object({
        data: z
          .array(
            z
              .object({
                id: z.string().meta({ description: 'The unique ID of the result.' }),
                data: z
                  .object({
                    description: z
                      .string()
                      .optional()
                      .meta({ description: 'A short description of the result.' }),
                    title: z.string().meta({ description: 'The title of the result.' }),
                    ...extraFields,
                  })
                  .strict(),
                meta: asCodeMetaSchema,
              })
              .strict()
          )
          .max(PAGINATION_MAX_SIZE)
          .meta({ description: 'List of results matching the query.' }),
        meta: asCodePaginationResponseMetaSchema,
      })
      .strict()
  );

/**
 * Creates the shared search response body schema: a page of results with
 * `id`, summary `data` (title, description, optional tags, plus any `extraFields`) and `meta`,
 * plus pagination `meta`. Use `getAsCodeSearchResponseSchemaWithoutTags` for item types that do
 * not support tags.
 */
export const getAsCodeSearchResponseSchema = <TExtra extends z.ZodRawShape = Record<never, never>>({
  extraFields = {} as TExtra,
}: {
  /** Additional, plugin specific, fields appended to each item's `data`. */
  extraFields?: TExtra;
} = {}) =>
  createSearchResponseSchema({
    tags: getAsCodeTagsSchema().optional(),
    ...extraFields,
  });

/** Same as `getAsCodeSearchResponseSchema`, but each item's `data` has no `tags` and no extra fields. */
export const getAsCodeSearchResponseSchemaWithoutTags = () => createSearchResponseSchema({});

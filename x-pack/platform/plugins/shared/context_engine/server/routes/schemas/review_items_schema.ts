/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import {
  DEFAULT_REVIEW_ITEMS_PAGE_SIZE,
  MAX_REVIEW_ITEM_RESOLUTIONS,
  MAX_REVIEW_ITEMS_PAGE_SIZE,
} from '../../../common/constants';
import { MAX_KI_ID_LENGTH } from '../../../common/step_types/ki';
import { validateInteger } from './ai_indices_schema';

const reviewItemIdSchema = (description: string) =>
  schema.string({ minLength: 1, maxLength: MAX_KI_ID_LENGTH, meta: { description } });

export const listReviewItemsQuerySchema = schema.object({
  size: schema.number({
    min: 1,
    max: MAX_REVIEW_ITEMS_PAGE_SIZE,
    defaultValue: DEFAULT_REVIEW_ITEMS_PAGE_SIZE,
    validate: validateInteger,
  }),
  after: schema.maybe(reviewItemIdSchema('The `next_after` of the previous page.')),
});

export const resolveReviewItemsBodySchema = schema.object({
  items: schema.arrayOf(
    schema.object({
      id: reviewItemIdSchema('The id of the review item.'),
      decision: schema.oneOf(
        [schema.literal('accept'), schema.literal('keep'), schema.literal('dismiss')],
        {
          meta: {
            description:
              '`accept` applies the proposal. `keep` keeps `keep_id` as written and tombstones the others. `dismiss` changes nothing.',
          },
        }
      ),
      keep_id: schema.maybe(reviewItemIdSchema('With `keep`: the fact or entity to keep.')),
    }),
    { minSize: 1, maxSize: MAX_REVIEW_ITEM_RESOLUTIONS }
  ),
});

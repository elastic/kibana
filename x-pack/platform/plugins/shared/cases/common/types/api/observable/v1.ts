/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { z, lazySchema, unboundedString } from '@kbn/zod/v4';
import {
  MAX_BULK_CREATE_OBSERVABLES,
  MAX_CASE_ID_LENGTH,
  MAX_OBSERVABLE_DESCRIPTION_LENGTH,
  MAX_OBSERVABLE_TYPE_KEY_LENGTH,
  MAX_OBSERVABLE_VALUE_LENGTH,
  MAX_OBSERVABLES_CURSOR_LENGTH,
  MAX_OBSERVABLES_FIND_PER_PAGE,
  MAX_OBSERVABLES_FIND_TYPE_KEYS,
  MAX_OBSERVABLES_PER_EVENT,
  MIN_BULK_DELETE_OBSERVABLE_IDS,
  OBSERVABLE_ID_MAX_LENGTH,
  OBSERVABLE_SORT_FIELDS,
} from '../../../constants';
import { limitedArraySchema, limitedStringSchema } from '../../../schema';
import { CaseObservableBaseSchema, CaseObservableSchema } from '../../domain/observable/v1';

// The bounds apply to requests only: the domain schema must keep parsing stored observables that predate them.
const BoundedObservableValueSchema = lazySchema(() => z.string().max(MAX_OBSERVABLE_VALUE_LENGTH));
const BoundedObservableDescriptionSchema = lazySchema(() =>
  z.string().max(MAX_OBSERVABLE_DESCRIPTION_LENGTH).nullable()
);

export const ObservablePostSchema = lazySchema(() =>
  CaseObservableBaseSchema.extend({
    value: BoundedObservableValueSchema,
    description: BoundedObservableDescriptionSchema,
  })
);

// A patch sends back the stored value and description, which can predate the bounds, so the schema can't
// apply them.
const OBSERVABLE_PATCH_FIELD_UNBOUNDED_REASON =
  'Length is enforced by validateChangedObservableLengths on the fields a patch changes; unchanged fields match the stored observable';

export const ObservablePatchSchema = lazySchema(() =>
  z.object({
    value: unboundedString({ reason: OBSERVABLE_PATCH_FIELD_UNBOUNDED_REASON }),
    description: unboundedString({ reason: OBSERVABLE_PATCH_FIELD_UNBOUNDED_REASON }).nullable(),
  })
);

export const AddObservableRequestSchema = z.object({
  observable: ObservablePostSchema,
});

export const UpdateObservableRequestSchema = z.object({
  observable: ObservablePatchSchema,
});

export const BulkAddObservablesRequestSchema = z.object({
  caseId: z.string(),
  observables: z.array(ObservablePostSchema),
});

export const BulkCreateObservablesRequestSchema = lazySchema(() =>
  z.object({
    observables: limitedArraySchema({
      codec: ObservablePostSchema,
      min: 1,
      max: MAX_BULK_CREATE_OBSERVABLES,
      fieldName: 'observables',
    }),
  })
);

export const BulkCreateObservablesResponseSchema = lazySchema(() =>
  z.object({
    /** The observables the request saved, in request order. */
    added: z.array(CaseObservableSchema),
    /** Inputs whose value the case already held in either store, or an earlier input had. */
    skipped_duplicates: z.array(CaseObservableBaseSchema),
    /** New inputs past the case's observable limit. */
    skipped_over_limit: z.array(CaseObservableBaseSchema),
    /** The observables the case holds after the request, across both stores. */
    total_observables: z.number(),
  })
);

const BoundedObservableIdSchema = limitedStringSchema({
  fieldName: 'observableId',
  min: 1,
  max: OBSERVABLE_ID_MAX_LENGTH,
});

export const BulkDeleteObservablesRequestSchema = lazySchema(() =>
  z.object({
    caseId: z.string(),
    observableIds: limitedArraySchema({
      codec: BoundedObservableIdSchema,
      min: MIN_BULK_DELETE_OBSERVABLE_IDS,
      max: MAX_OBSERVABLES_PER_EVENT,
      fieldName: 'observableIds',
    }),
  })
);

export const BulkGetObservablesRequestSchema = lazySchema(() =>
  z.object({
    caseId: z.string(),
    observableIds: limitedArraySchema({
      codec: BoundedObservableIdSchema,
      min: 1,
      max: MAX_OBSERVABLES_PER_EVENT,
      fieldName: 'observableIds',
    }),
  })
);

/** Only observables of these types; none or an empty list means every type. */
const ObservableTypeKeysFilterSchema = lazySchema(() =>
  z.array(z.string().max(MAX_OBSERVABLE_TYPE_KEY_LENGTH)).max(MAX_OBSERVABLES_FIND_TYPE_KEYS)
);

/** Only the observables whose type key and value this other case also holds, in either store. */
const InCommonWithCaseIdSchema = lazySchema(() => z.string().min(1).max(MAX_CASE_ID_LENGTH));

export const GetAllObservablesRequestSchema = lazySchema(() =>
  z.object({
    caseId: z.string(),
    typeKeys: ObservableTypeKeysFilterSchema.optional(),
    inCommonWithCaseId: InCommonWithCaseIdSchema.optional(),
  })
);

export const ObservableSortFieldSchema = lazySchema(() => z.enum(OBSERVABLE_SORT_FIELDS));

export const FindObservablesRequestSchema = lazySchema(() =>
  z.object({
    perPage: z.number().int().min(1).max(MAX_OBSERVABLES_FIND_PER_PAGE).optional(),
    inCommonWithCaseId: InCommonWithCaseIdSchema.optional(),
    /** The `cursor` of the previous page; leave it out for the first page. */
    cursor: z.string().max(MAX_OBSERVABLES_CURSOR_LENGTH).optional(),
    sortField: ObservableSortFieldSchema.optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
    typeKeys: ObservableTypeKeysFilterSchema.optional(),
    /** Only observables whose value starts with it, ignoring case. */
    search: z.string().max(MAX_OBSERVABLE_VALUE_LENGTH).optional(),
  })
);

export const FindObservablesResponseSchema = lazySchema(() =>
  z.object({
    observables: z.array(CaseObservableSchema),
    /** How many observables match the filters, across every page. */
    total: z.number(),
    /** Pass it back to get the next page; `null` on the last page. */
    cursor: z.string().nullable(),
  })
);

export type ObservablePost = z.infer<typeof ObservablePostSchema>;
export type ObservablePatch = z.infer<typeof ObservablePatchSchema>;
export type AddObservableRequest = z.infer<typeof AddObservableRequestSchema>;
export type UpdateObservableRequest = z.infer<typeof UpdateObservableRequestSchema>;
export type BulkAddObservablesRequest = z.infer<typeof BulkAddObservablesRequestSchema>;
export type BulkCreateObservablesRequest = z.infer<typeof BulkCreateObservablesRequestSchema>;
export type BulkCreateObservablesResponse = z.infer<typeof BulkCreateObservablesResponseSchema>;
export type BulkDeleteObservablesRequest = z.infer<typeof BulkDeleteObservablesRequestSchema>;
export type BulkGetObservablesRequest = z.infer<typeof BulkGetObservablesRequestSchema>;
export type GetAllObservablesRequest = z.infer<typeof GetAllObservablesRequestSchema>;
export type ObservableSortField = z.infer<typeof ObservableSortFieldSchema>;
export type FindObservablesRequest = z.infer<typeof FindObservablesRequestSchema>;
export type FindObservablesResponse = z.infer<typeof FindObservablesResponseSchema>;

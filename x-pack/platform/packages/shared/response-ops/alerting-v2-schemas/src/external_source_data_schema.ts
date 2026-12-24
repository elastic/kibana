/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LICENSE_TYPE, type LicenseType } from '@kbn/licensing-types';
import { isoDateTime, lazySchema, z } from '@kbn/zod/v4';
import { actorSchema, entityIdSchema, ENTITY_ID_NOTE, queryIntSchema, tagsSchema } from './common';
import {
  FIND_DEFAULT_PER_PAGE,
  FIND_MAX_RESULT_WINDOW,
  ID_MAX_LENGTH,
  EXTERNAL_SOURCE_TYPES,
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  MAX_PER_PAGE,
  MAX_SEARCH_LENGTH,
} from './constants';

const METADATA_NAME_DESCRIPTION = 'External source name.';
const METADATA_DESCRIPTION_DESCRIPTION =
  'Human-readable description of the external source. Omit to leave it unset; send `null` on PATCH to clear it. An empty string is rejected.';
const METADATA_TAGS_DESCRIPTION = 'Tags for categorization, e.g. ["production", "datadog"].';
const METADATA_ROUTING_TAGS_DESCRIPTION =
  'Routing tags that link alerts from this external source to action policies. An action policy applies when its `matcher.tags` contains at least one of these tags. Only allowed when kind is "alert".';
const ROUTING_TAGS_KIND_MESSAGE = 'metadata.routing_tags is only allowed when kind is "alert".';

/** Kind */

export const externalSourceKindSchema = lazySchema(() =>
  z
    .union([
      z
        .literal('alert')
        .describe(
          'Each incoming event creates or updates an alert that is tracked until it recovers.'
        ),
      z
        .literal('signal')
        .describe(
          'Each incoming event is stored as a signal you can query. Alerts are not created and notifications are not sent.'
        ),
    ])
    .describe(
      'Whether events from this external source become alerts (`alert`) or signals (`signal`).'
    )
);

export type ExternalSourceKind = z.infer<typeof externalSourceKindSchema>;

/** Type */

export const externalSourceTypeSchema = lazySchema(() =>
  z
    .enum(EXTERNAL_SOURCE_TYPES)
    .describe(
      'The system the external source receives events from. Kibana creates a receive-only connector of this type to receive them. It cannot be changed after the external source is created.'
    )
);

export type ExternalSourceType = z.infer<typeof externalSourceTypeSchema>;

/** Metadata */

const metadataNameSchema = lazySchema(() => z.string().max(MAX_NAME_LENGTH).trim().min(1));
const metadataDescriptionSchema = lazySchema(() =>
  z.string().max(MAX_DESCRIPTION_LENGTH).trim().min(1)
);
const metadataTagsSchema = lazySchema(() => tagsSchema.min(1));

const externalSourceMetadataSchema = lazySchema(() =>
  z
    .object({
      name: metadataNameSchema.describe(METADATA_NAME_DESCRIPTION),
      description: metadataDescriptionSchema.optional().describe(METADATA_DESCRIPTION_DESCRIPTION),
      tags: metadataTagsSchema.optional().describe(METADATA_TAGS_DESCRIPTION),
      routing_tags: metadataTagsSchema.optional().describe(METADATA_ROUTING_TAGS_DESCRIPTION),
    })
    .strict()
    .describe('External source metadata.')
    .meta({ id: 'alerting_external_source_metadata' })
);

/** The PATCH counterpart of {@link externalSourceMetadataSchema}: leaves move, and clear, independently. */
const externalSourceMetadataPatchSchema = lazySchema(() =>
  z
    .object({
      name: metadataNameSchema.optional().describe(METADATA_NAME_DESCRIPTION),
      description: metadataDescriptionSchema
        .nullable()
        .optional()
        .describe(METADATA_DESCRIPTION_DESCRIPTION),
      tags: metadataTagsSchema.nullable().optional().describe(METADATA_TAGS_DESCRIPTION),
      routing_tags: metadataTagsSchema
        .nullable()
        .optional()
        .describe(METADATA_ROUTING_TAGS_DESCRIPTION),
    })
    .strict()
    .describe('External source metadata to change. Omitted fields are kept.')
);

/** ID */

/**
 * External source ID. IDs that start with `_` are rejected so that an ID can never shadow a
 * subpath of the external sources API, such as `_types`.
 */
export const externalSourceIdSchema = lazySchema(() =>
  entityIdSchema.refine((id) => !id.startsWith('_'), 'Must not start with an underscore.')
);

/** Connector */

const connectorIdSchema = lazySchema(() =>
  z
    .string()
    .min(1)
    .max(ID_MAX_LENGTH)
    .describe(
      'The ID of the connector that receives the events for this external source. Kibana creates it with the external source, and it cannot be changed.'
    )
);

const isRoutingTagsAllowedForKind = (data: {
  kind: ExternalSourceKind;
  metadata: { routing_tags?: string[] };
}): boolean => data.kind === 'alert' || data.metadata.routing_tags === undefined;

const externalSourceDataBaseSchema = lazySchema(() =>
  z.object({
    type: externalSourceTypeSchema,
    kind: externalSourceKindSchema,
    metadata: externalSourceMetadataSchema,
  })
);

/**
 * The stored fields of an external source that callers set, which a PATCH is merged into and
 * validated against. The connector is created with the external source and is not part of it.
 */
export const externalSourceDataSchema = lazySchema(() =>
  externalSourceDataBaseSchema.strict().refine(isRoutingTagsAllowedForKind, {
    message: ROUTING_TAGS_KIND_MESSAGE,
    path: ['metadata', 'routing_tags'],
  })
);

export type ExternalSourceData = z.infer<typeof externalSourceDataSchema>;

/**
 * Data accepted when creating an external source. The `id` is optional; when omitted, Kibana
 * generates one. Kibana creates a connector of the given `type` for the external source.
 */
export const createExternalSourceDataSchema = lazySchema(() =>
  externalSourceDataBaseSchema
    .extend({
      id: externalSourceIdSchema
        .optional()
        .describe(
          `The external source ID. It must not start with an underscore. If omitted, Kibana generates one. If an external source with this ID already exists, the request fails with a 409 error. ${ENTITY_ID_NOTE}`
        ),
    })
    .strict()
    .refine(isRoutingTagsAllowedForKind, {
      message: ROUTING_TAGS_KIND_MESSAGE,
      path: ['metadata', 'routing_tags'],
    })
    .meta({ id: 'alerting_new_external_source' })
);

export type CreateExternalSourceData = z.infer<typeof createExternalSourceDataSchema>;

/**
 * Data accepted when creating or replacing an external source at a known ID. The ID comes from the
 * path. A create makes a connector of the given `type`. A replace keeps the existing connector,
 * and its `type` must match the stored one.
 */
export const putExternalSourceDataSchema = lazySchema(() =>
  externalSourceDataBaseSchema
    .strict()
    .refine(isRoutingTagsAllowedForKind, {
      message: ROUTING_TAGS_KIND_MESSAGE,
      path: ['metadata', 'routing_tags'],
    })
    .meta({ id: 'alerting_put_external_source' })
);

export type PutExternalSourceData = z.infer<typeof putExternalSourceDataSchema>;

/**
 * Data accepted when updating an external source. Omitted fields are kept and `null` clears an
 * optional field. `kind`, `type` and `connector_id` are not accepted: an external source keeps the
 * kind, system and connector it was created with.
 */
export const updateExternalSourceDataSchema = lazySchema(() =>
  z
    .object({
      metadata: externalSourceMetadataPatchSchema.optional(),
    })
    .strict()
    .meta({ id: 'alerting_update_external_source' })
);

export type UpdateExternalSourceData = z.infer<typeof updateExternalSourceDataSchema>;

/** An external source as returned by the external source client. */
export const externalSourceResponseSchema = lazySchema(() =>
  externalSourceDataBaseSchema
    .extend({
      id: z.string().describe('Unique external source identifier.'),
      connector_id: connectorIdSchema,
      version: z
        .number()
        .int()
        .min(1)
        .describe('Configuration version of the external source, incremented on every change.'),
      created_by: actorSchema.nullable().describe('Actor who created the external source.'),
      created_at: isoDateTime().describe('ISO timestamp when the external source was created.'),
      updated_by: actorSchema.nullable().describe('Actor who last updated the external source.'),
      updated_at: isoDateTime().describe(
        'ISO timestamp when the external source was last updated.'
      ),
    })
    .meta({ id: 'alerting_external_source_response' })
);

export type ExternalSourceResponse = z.infer<typeof externalSourceResponseSchema>;

/** Sort field for listing external sources. */
export const findExternalSourcesSortFieldSchema = lazySchema(() =>
  z.enum(['name', 'kind', 'type']).describe('The available fields to sort external sources by.')
);

export type FindExternalSourcesSortField = z.infer<typeof findExternalSourcesSortFieldSchema>;

/** Query parameters for the find external sources (list) API. */
export const findExternalSourcesRequestSchema = lazySchema(() =>
  z
    .object({
      page: queryIntSchema({ min: 1, max: FIND_MAX_RESULT_WINDOW })
        .optional()
        .describe('The page number to return. Defaults to 1.'),
      per_page: queryIntSchema({ min: 1, max: MAX_PER_PAGE })
        .optional()
        .describe('The number of external sources to return per page. Defaults to 20.'),
      search: z
        .string()
        .trim()
        .min(1)
        .max(MAX_SEARCH_LENGTH)
        .optional()
        .describe('A text string to search across external source names and descriptions.'),
      sort_field: findExternalSourcesSortFieldSchema
        .optional()
        .describe('The field to sort external sources by.'),
      sort_order: z.enum(['asc', 'desc']).optional().describe('The sort direction.'),
      connector_id: connectorIdSchema
        .optional()
        .describe('Only return the external sources that use this connector.'),
      type: externalSourceTypeSchema
        .optional()
        .describe('Only return the external sources that receive events from this system.'),
    })
    .strict()
    .refine(
      ({ page = 1, per_page = FIND_DEFAULT_PER_PAGE }) => page * per_page <= FIND_MAX_RESULT_WINDOW,
      { message: `page * per_page cannot exceed ${FIND_MAX_RESULT_WINDOW}.`, path: ['page'] }
    )
);

export type FindExternalSourcesRequest = z.infer<typeof findExternalSourcesRequestSchema>;

/** A page of external sources. */
export const findExternalSourcesResponseSchema = lazySchema(() =>
  z
    .object({
      items: z.array(externalSourceResponseSchema).describe('The list of external sources.'),
      total: z.number().describe('The number of external sources matching the query.'),
      page: z.number().describe('The current page number.'),
      per_page: z.number().describe('The number of external sources per page.'),
    })
    .describe('Paginated list of external sources.')
    .meta({ id: 'alerting_external_source_list_response' })
);

export type FindExternalSourcesResponse = z.infer<typeof findExternalSourcesResponseSchema>;

/** Availability */

// LICENSE_TYPE is a numeric enum, so its values also hold the numeric ranks; keep the names only.
const LICENSE_TYPE_NAMES: ReadonlySet<string> = new Set(
  Object.values(LICENSE_TYPE).filter((value): value is string => typeof value === 'string')
);

const isLicenseType = (value: unknown): value is LicenseType =>
  typeof value === 'string' && LICENSE_TYPE_NAMES.has(value);

/**
 * The per-type conditions behind `available`. Each one must hold, along with the cluster-wide
 * `inbound_events_enabled`, for the type to be available.
 */
const externalSourceTypeChecksSchema = lazySchema(() =>
  z
    .object({
      connector_type_registered: z
        .boolean()
        .describe('Whether the connector type is registered on this cluster.'),
      enabled_in_config: z
        .boolean()
        .describe(
          'Whether the connector type is enabled in `xpack.actions.enabledActionTypes`. False when the connector type is not registered.'
        ),
      enabled_in_license: z
        .boolean()
        .describe(
          'Whether the current license allows the connector type. False when the connector type is not registered.'
        ),
    })
    .describe('The conditions that decide `available`. Use them to explain an unavailable type.')
);

/**
 * Whether an external source of a type can be created on this cluster. The checks pass through
 * the actions plugin's view of the connector type, so the UI can explain them the same way the
 * Connectors page does.
 */
export const externalSourceTypeAvailabilitySchema = lazySchema(() =>
  z
    .object({
      type: externalSourceTypeSchema,
      connector_type_id: z
        .string()
        .describe(
          'The connector type that receives the events of this external source type. Use it to look up the connector type in the actions API.'
        ),
      available: z
        .boolean()
        .describe(
          'Whether an external source of this type can be created. True when every check passes and `inbound_events_enabled` is true.'
        ),
      minimum_license_required: z
        .custom<LicenseType>(isLicenseType, { message: 'Expected a Kibana license type.' })
        .optional()
        .describe(
          'The minimum license the connector type needs, as reported by the actions plugin. Omitted when the connector type is not registered.'
        ),
      checks: externalSourceTypeChecksSchema,
    })
    .meta({ id: 'alerting_external_source_type_availability' })
);

export type ExternalSourceTypeAvailability = z.infer<typeof externalSourceTypeAvailabilitySchema>;

/** Every external source type with its availability on this cluster. */
export const listExternalSourceTypesResponseSchema = lazySchema(() =>
  z
    .object({
      inbound_events_enabled: z
        .boolean()
        .describe(
          'Whether connectors can receive events on this cluster (`xpack.actions.inboundEvents.enabled`). When false, no external source type is available.'
        ),
      types: z
        .array(externalSourceTypeAvailabilitySchema)
        .describe('Every external source type, in a stable order.'),
    })
    .describe('The external source types and whether each can be used on this cluster.')
    .meta({ id: 'alerting_external_source_type_list_response' })
);

export type ListExternalSourceTypesResponse = z.infer<typeof listExternalSourceTypesResponseSchema>;

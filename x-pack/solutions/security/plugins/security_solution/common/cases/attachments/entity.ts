/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { SECURITY_ENTITY_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';
import { EntityType } from '@kbn/entity-store/common';

export const MAX_ENTITY_NAME_LENGTH = 256;
export const MAX_ENTITY_RISK_LEVEL_LENGTH = 50;
export const MAX_ENTITY_ATTACHMENT_ID_LENGTH = 1000;
export const MIN_ENTITY_RISK_SCORE = 0;
export const MAX_ENTITY_RISK_SCORE = 100;

const EntityAttachmentMetadataSchema = lazySchema(() =>
  z
    .object({
      /** Human-readable entity name, used as the link label in the attachment view. */
      entityName: z.string().max(MAX_ENTITY_NAME_LENGTH),
      /** The kind of entity (user, host, service, generic). */
      entityType: EntityType,
      /** Optional risk score (0-100) captured at attach time. */
      riskScore: z.number().min(MIN_ENTITY_RISK_SCORE).max(MAX_ENTITY_RISK_SCORE).optional(),
      /** Optional risk level (e.g. Low, Moderate, High, Critical) captured at attach time. */
      riskLevel: z.string().max(MAX_ENTITY_RISK_LEVEL_LENGTH).optional(),
      /**
       * The entity store index pattern the attached entity lives in. Read by the Cases
       * platform (`getIndexFromMetadata`) so the "already attached" duplicate check can
       * pair this attachment's id with an index — unified attachment matching requires a
       * 1:1 id/index mapping, and without it the attachment is dropped from the check.
       */
      index: z.string().max(256).optional(),
    })
    .strict()
);

export const EntityAttachmentPayloadSchema = lazySchema(() =>
  z
    .object({
      type: z.literal(SECURITY_ENTITY_ATTACHMENT_TYPE),
      owner: z.string().max(100),
      /**
       * The canonical entity id (EUID) from the entity store, e.g.
       * `user:alice@host@namespace`. Stored verbatim so the attachment view can
       * resolve the entity with a single `terms` query on `entity.id` instead of
       * OR-ing a raw identity value across every candidate ECS field.
       */
      attachmentId: z.string().max(MAX_ENTITY_ATTACHMENT_ID_LENGTH),
      metadata: EntityAttachmentMetadataSchema,
    })
    .strict()
);

export type EntityAttachmentPayload = z.infer<typeof EntityAttachmentPayloadSchema>;
export type EntityAttachmentMetadata = z.infer<typeof EntityAttachmentMetadataSchema>;

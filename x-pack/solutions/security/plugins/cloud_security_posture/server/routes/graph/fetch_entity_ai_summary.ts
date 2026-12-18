/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { EntityMetadataClient } from '@kbn/entity-store/server';
import type { AiSummaryMetadataDoc, AiSummaryVariantMode } from '@kbn/entity-store/common';
import { AI_SUMMARY_EVENT_ACTION, buildAiSummaryVariantFilter } from '@kbn/entity-store/common';
import { AI_SUMMARY_TEXT_MAX_LENGTH } from '@kbn/cloud-security-posture-common/schema/graph/v1';
import type { GraphAiSummary } from './types';

const FORBIDDEN_STATUS_CODE = 403;
const INDEX_NOT_FOUND_EXCEPTION = 'index_not_found_exception';

const getStatusCode = (error: unknown): number | undefined =>
  typeof error === 'object' && error !== null && 'statusCode' in error
    ? Number(error.statusCode)
    : undefined;

const getMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Reads an entity's latest persisted AI summary of the given variant (`single` entity or `resolved`
 * group) and maps it to the compact graph shape (the first highlight's text). The graph reads it for
 * the origin entity and for the actors of the origin events.
 *
 * Resolves to `undefined` when there is nothing to show or the read fails, so a summary problem
 * never fails the graph. The entity id is never logged: entity ids may contain PII.
 */
export const fetchEntityAiSummary = async ({
  metadataClient,
  logger,
  entityId,
  mode,
}: {
  metadataClient: Pick<EntityMetadataClient, 'getLatestByEntityId'>;
  logger: Logger;
  entityId: string;
  mode: AiSummaryVariantMode;
}): Promise<GraphAiSummary | undefined> => {
  try {
    const doc = await metadataClient.getLatestByEntityId<AiSummaryMetadataDoc>({
      entityId,
      eventAction: AI_SUMMARY_EVENT_ACTION,
      filter: buildAiSummaryVariantFilter(mode),
    });
    if (!doc) return undefined;

    const highlights = doc['Ai_summary.highlights'];
    const firstText = Array.isArray(highlights) ? highlights[0]?.text : undefined;
    if (typeof firstText !== 'string' || firstText.trim() === '') return undefined;
    // The entity store bounds the text when it persists a summary, but a doc written by another
    // writer could exceed the response schema, which would fail the whole graph: skip it instead.
    if (firstText.length > AI_SUMMARY_TEXT_MAX_LENGTH) return undefined;

    return { text: firstText };
  } catch (error) {
    if (getStatusCode(error) === FORBIDDEN_STATUS_CODE) {
      logger.debug('Entity AI summary is not readable by the current user');
      return undefined;
    }
    const message = getMessage(error);
    if (message.includes(INDEX_NOT_FOUND_EXCEPTION)) {
      logger.debug('Entity metadata datastream does not exist, skipping the entity AI summary');
      return undefined;
    }
    logger.warn(`Failed to read entity AI summary: ${message}`);
    return undefined;
  }
};

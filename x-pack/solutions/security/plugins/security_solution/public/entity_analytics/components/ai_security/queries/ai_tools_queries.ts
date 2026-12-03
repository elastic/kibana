/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import { getEntityAlias, SET_UNMAPPED_NULLIFY } from '../../home/entities_grid/queries/esql';

/** The user rows of one person: the resolution target and every row resolved to it. */
export const buildPersonGroupQuery = (spaceId: string, targetId: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getEntityAlias(spaceId)}`,
    `| WHERE entity.EngineMetadata.Type == "user" AND (entity.id == ${escapeStringValue(
      targetId
    )} OR MV_CONTAINS(entity.relationships.resolution.resolved_to, ${escapeStringValue(
      targetId
    )}))`,
    '| KEEP entity.id, entity.namespace, user.email',
    '| LIMIT 100',
  ].join('\n');

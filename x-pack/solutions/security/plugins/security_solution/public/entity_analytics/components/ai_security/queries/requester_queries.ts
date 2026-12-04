/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import {
  getEntityAlias,
  SET_UNMAPPED_NULLIFY,
  toList,
} from '../../home/entities_grid/queries/esql';

/** What the person lookup reads from a user row. */
const USER_ROW_COLUMNS = [
  'entity.id',
  'entity.name',
  'entity.namespace',
  'user.id',
  'user.email',
  'user.full_name',
  'entity.relationships.resolution.resolved_to',
  'entity.risk.calculated_level',
  'entity.risk.calculated_score_norm',
  'entity.relationships.resolution.risk.calculated_level',
  'entity.relationships.resolution.risk.calculated_score_norm',
] as const;

/**
 * The user rows a vendor's account makes: the vendor's name is the row's namespace and the account's
 * email is the row's email. Found by those two fields, so AI security builds no store ID.
 */
export const buildAccountRowsQuery = (spaceId: string, tools: readonly string[]): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getEntityAlias(spaceId)}`,
    `| WHERE entity.EngineMetadata.Type == "user" AND entity.namespace IN (${tools
      .map((tool) => escapeStringValue(tool))
      .join(', ')})`,
    `| KEEP ${USER_ROW_COLUMNS.join(', ')}`,
    '| LIMIT 1000',
  ].join('\n');

/** The rows the account rows resolve to: the people. */
export const buildPeopleQuery = (spaceId: string, entityIds: readonly string[]): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getEntityAlias(spaceId)}`,
    `| WHERE entity.id IN (${toList(entityIds)})`,
    `| KEEP ${USER_ROW_COLUMNS.join(', ')}, asset.criticality`,
    `| LIMIT ${Math.max(entityIds.length, 1)}`,
  ].join('\n');

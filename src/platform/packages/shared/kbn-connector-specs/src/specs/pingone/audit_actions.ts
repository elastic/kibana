/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { embedded, environmentPath, scimString, withoutLinks } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import { readPage } from './list_page';
import type { SearchAuditActivitiesInput } from './types';
import { SearchAuditActivitiesInputSchema } from './types';

/** PingOne's activity time format, yyyy-MM-dd'T'HH:mm:ss.SSSZ in UTC. */
const toPingOneTime = (value: string): string => new Date(Date.parse(value)).toISOString();

/** The SCIM filter of a search: the time range, and at most one actor, resource or action clause. */
export const buildActivityFilter = (input: SearchAuditActivitiesInput): string => {
  const clauses = [
    `recordedAt ge ${scimString(toPingOneTime(input.startTime ?? ''))}`,
    `recordedAt lt ${scimString(toPingOneTime(input.endTime ?? ''))}`,
  ];
  // actors.user.id is the attribute both activities pages accept with eq.
  if (input.actorUserId !== undefined)
    clauses.push(`actors.user.id eq ${scimString(input.actorUserId)}`);
  if (input.resourceId !== undefined)
    clauses.push(`resources.id eq ${scimString(input.resourceId)}`);
  if (input.actionType !== undefined)
    clauses.push(`action.type eq ${scimString(input.actionType)}`);
  return clauses.join(' and ');
};

export const auditActions: ConnectorSpec['actions'] = {
  searchAuditActivities: {
    isTool: true,
    // A search sent as POST so that filter values (user IDs) stay out of the URL; it changes nothing.
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchAuditActivities,
    input: SearchAuditActivitiesInputSchema,
    handler: async (ctx, input: SearchAuditActivitiesInput) => {
      const page = await readPage(ctx, {
        action: 'searchAuditActivities',
        path: `${environmentPath(ctx)}/activities`,
        params: {},
        nextLink: input.nextLink,
        body:
          input.nextLink === undefined
            ? {
                filter: buildActivityFilter(input),
                ...(input.limit !== undefined ? { limit: input.limit } : {}),
              }
            : undefined,
      });
      return {
        next: page.next,
        count: page.count,
        size: page.size,
        activities: embedded(page.data, 'activities').map(withoutLinks),
      };
    },
  },
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kiUri } from '../../common/ki_uri';
import { isKiDeleted } from '../ai_indices/ki_revision';
import type { DreamedKi } from '../dreaming/dreamed_ki';
import { parseRelationship } from './gather';
import type { MaintenanceReader } from './reader';

/**
 * The live relationships that link each of the items, by the id of each end. Adds the newest
 * revision of the ends that are missing from `kis`.
 */
export const readLinks = async (
  reader: Pick<MaintenanceReader, 'citing' | 'latestByIds'>,
  itemIds: readonly string[],
  kis: Map<string, DreamedKi>
): Promise<Map<string, DreamedKi[]>> => {
  const linking =
    itemIds.length > 0
      ? (await reader.citing(itemIds.map(kiUri), 'relationships')).filter((ki) => !isKiDeleted(ki))
      : [];
  const links = new Map<string, DreamedKi[]>();
  const endIds: string[] = [];
  for (const link of linking) {
    const parsedLink = parseRelationship(link);
    for (const endId of parsedLink ? [parsedLink.from, parsedLink.to] : []) {
      links.set(endId, [...(links.get(endId) ?? []), link]);
      endIds.push(endId);
    }
  }
  const ends = await reader.latestByIds(endIds.filter((endId) => !kis.has(endId)));
  for (const [endId, ki] of ends) {
    kis.set(endId, ki);
  }
  return links;
};

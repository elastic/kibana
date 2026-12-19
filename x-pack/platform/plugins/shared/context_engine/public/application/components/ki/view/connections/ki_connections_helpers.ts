/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ABOUT_RELATIONSHIP_TYPE } from '../../../../../../common/dreaming';
import type { KiConnection } from '../../../../../../common/http_api/knowledge_indicators';
import { UNTYPED_KI_TREE_TYPE, getKiTypeLabel } from '../../shared/ki_type_groups';

type KiConnectionDirection = KiConnection['direction'];

/** The connections of one relationship type, in one direction, to one type of document. */
export interface KiConnectionGroup {
  key: string;
  relation: string;
  label: string;
  direction: KiConnectionDirection;
  type?: string;
  typeLabel?: string;
  connections: KiConnection[];
}

/** The facts of one type that are about the open entity. */
export interface KiMentionGroup {
  key: string;
  type?: string;
  typeLabel: string;
  connections: KiConnection[];
}

export interface SplitKiConnections {
  connected: KiConnectionGroup[];
  mentions: KiMentionGroup[];
}

/** `sells_in` → `Sells in`. Relationship types are data, so they are not translated. */
export const getKiRelationLabel = (relation: string): string => {
  const words = relation.replace(/_+/g, ' ').trim();
  return words.length > 0 ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : relation;
};

const isMention = ({ relation, direction }: KiConnection): boolean =>
  relation === ABOUT_RELATIONSHIP_TYPE && direction === 'incoming';

const DIRECTION_ORDER: Record<KiConnectionDirection, number> = { outgoing: 0, incoming: 1 };

const compareTypes = (a: string | undefined, b: string | undefined): number =>
  (a ?? '').localeCompare(b ?? '');

const compareConnectionGroups = (a: KiConnectionGroup, b: KiConnectionGroup): number =>
  a.relation.localeCompare(b.relation) ||
  DIRECTION_ORDER[a.direction] - DIRECTION_ORDER[b.direction] ||
  compareTypes(a.type, b.type);

const groupConnected = (connections: KiConnection[]): KiConnectionGroup[] => {
  const groups = new Map<string, KiConnectionGroup>();
  for (const connection of connections) {
    const { relation, direction, ki } = connection;
    const key = `${relation}|${direction}|${ki.type ?? ''}`;
    const group = groups.get(key);
    if (group) {
      group.connections.push(connection);
      continue;
    }
    groups.set(key, {
      key,
      relation,
      label: getKiRelationLabel(relation),
      direction,
      ...(ki.type !== undefined ? { type: ki.type, typeLabel: getKiTypeLabel(ki.type) } : {}),
      connections: [connection],
    });
  }
  return [...groups.values()].sort(compareConnectionGroups);
};

const groupMentions = (connections: KiConnection[]): KiMentionGroup[] => {
  const groups = new Map<string, KiMentionGroup>();
  for (const connection of connections) {
    const { type } = connection.ki;
    const key = type ?? '';
    const group = groups.get(key);
    if (group) {
      group.connections.push(connection);
      continue;
    }
    groups.set(key, {
      key,
      ...(type !== undefined ? { type } : {}),
      typeLabel: getKiTypeLabel(type ?? UNTYPED_KI_TREE_TYPE),
      connections: [connection],
    });
  }
  return [...groups.values()].sort((a, b) => compareTypes(a.type, b.type));
};

/**
 * Splits the connections of a KI into the documents it is connected to and, for an entity, the
 * facts that are about it. Groups are sorted; connections keep the order they came in.
 */
export const splitKiConnections = (connections: KiConnection[]): SplitKiConnections => ({
  connected: groupConnected(connections.filter((connection) => !isMention(connection))),
  mentions: groupMentions(connections.filter(isMention)),
});

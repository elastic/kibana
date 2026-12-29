/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ABOUT_RELATIONSHIP_TYPE } from '../../../../../../common/dreaming';
import type { KiConnection } from '../../../../../../common/http_api/knowledge_indicators';
import { getKiTypeGroupId, getKiTypeLabel } from '../../shared/ki_type_groups';

/** The connections of one relationship type to one type of document. */
export interface KiConnectionGroup {
  key: string;
  relation: string;
  label: string;
  type?: string;
  typeLabel?: string;
  connections: KiConnection[];
}

/** The facts of one type that are about the open entity. */
export interface KiMentionGroup {
  key: string;
  type: string;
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

/** An `about` relationship read from the entity's side: the other end is a fact. */
const isMention = ({ relation, ki }: KiConnection): boolean =>
  relation === ABOUT_RELATIONSHIP_TYPE &&
  ki.type !== undefined &&
  getKiTypeGroupId(ki.type) === 'fact';

const compareTypes = (a: string | undefined, b: string | undefined): number =>
  (a ?? '').localeCompare(b ?? '');

const compareConnectionGroups = (a: KiConnectionGroup, b: KiConnectionGroup): number =>
  a.relation.localeCompare(b.relation) || compareTypes(a.type, b.type);

const groupConnected = (connections: KiConnection[]): KiConnectionGroup[] => {
  const groups = new Map<string, KiConnectionGroup>();
  for (const connection of connections) {
    const { relation, ki } = connection;
    const key = `${relation}|${ki.type ?? ''}`;
    const group = groups.get(key);
    if (group) {
      group.connections.push(connection);
      continue;
    }
    groups.set(key, {
      key,
      relation,
      label: getKiRelationLabel(relation),
      ...(ki.type !== undefined ? { type: ki.type, typeLabel: getKiTypeLabel(ki.type) } : {}),
      connections: [connection],
    });
  }
  return [...groups.values()].sort(compareConnectionGroups);
};

const groupMentions = (connections: KiConnection[]): KiMentionGroup[] => {
  const groups = new Map<string, KiMentionGroup>();
  for (const connection of connections) {
    const type = connection.ki.type ?? '';
    const group = groups.get(type);
    if (group) {
      group.connections.push(connection);
      continue;
    }
    groups.set(type, {
      key: type,
      type,
      typeLabel: getKiTypeLabel(type),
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

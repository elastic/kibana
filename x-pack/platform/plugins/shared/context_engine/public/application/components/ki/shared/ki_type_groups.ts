/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  ENTITY_TYPE_PREFIX,
  FACT_TYPE_PREFIX,
  RELATIONSHIP_KI_TYPE,
} from '../../../../../common/dreaming';
import { MAX_KI_TYPE_FILTER_LENGTH } from '../../../../../common/constants';
import type { KiTypeCount } from '../../../../../common/http_api/ai_indices';

/** The top level of the Knowledge documents tree, in display order. */
export type KiTypeGroupId = 'entity' | 'fact' | 'other';

interface KiTypeGroupConfig {
  id: KiTypeGroupId;
  /** KI types that start with this belong to the group. Empty for the catch-all group. */
  prefix: string;
  label: string;
  /** One line under the group name saying what its documents are. */
  description: string;
}

const KI_TYPE_GROUPS: readonly KiTypeGroupConfig[] = [
  {
    id: 'entity',
    prefix: ENTITY_TYPE_PREFIX,
    label: i18n.translate('xpack.contextEngine.knowledgeDocuments.tree.entitiesGroupLabel', {
      defaultMessage: 'Entities',
    }),
    description: i18n.translate(
      'xpack.contextEngine.knowledgeDocuments.tree.entitiesGroupDescription',
      { defaultMessage: 'The services, hosts, people and teams that facts mention' }
    ),
  },
  {
    id: 'fact',
    prefix: FACT_TYPE_PREFIX,
    label: i18n.translate('xpack.contextEngine.knowledgeDocuments.tree.factsGroupLabel', {
      defaultMessage: 'Facts',
    }),
    description: i18n.translate(
      'xpack.contextEngine.knowledgeDocuments.tree.factsGroupDescription',
      {
        defaultMessage: 'What agents learned in conversations',
      }
    ),
  },
  {
    // Types dreaming does not write, such as the ones an automation writes. Each is still listed.
    id: 'other',
    prefix: '',
    label: i18n.translate('xpack.contextEngine.knowledgeDocuments.tree.otherTypesGroupLabel', {
      defaultMessage: 'Other types',
    }),
    description: i18n.translate(
      'xpack.contextEngine.knowledgeDocuments.tree.otherTypesGroupDescription',
      { defaultMessage: 'Documents that sources and automations write' }
    ),
  },
];

/**
 * The tree's row for documents without a type the list can filter by (no type, or a longer one
 * than the filter takes). Not a real type: the NUL character keeps it apart from any stored one.
 */
export const UNTYPED_KI_TREE_TYPE = '\u0000untyped';

const untypedLabel = i18n.translate('xpack.contextEngine.knowledgeDocuments.tree.untypedLabel', {
  defaultMessage: 'No type',
});

const getGroupConfig = (id: KiTypeGroupId): KiTypeGroupConfig =>
  KI_TYPE_GROUPS.find((group) => group.id === id) ?? KI_TYPE_GROUPS[KI_TYPE_GROUPS.length - 1];

export const getKiTypeGroupLabel = (id: KiTypeGroupId): string => getGroupConfig(id).label;

/**
 * The tree group of a KI type. Undefined for relationships: they link documents and are shown
 * with the documents they link, not browsed on their own.
 */
export const getKiTypeGroupId = (type: string): KiTypeGroupId | undefined => {
  if (type === RELATIONSHIP_KI_TYPE) {
    return undefined;
  }
  if (type === UNTYPED_KI_TREE_TYPE) {
    return 'other';
  }
  if (type.startsWith(ENTITY_TYPE_PREFIX)) {
    return 'entity';
  }
  if (type.startsWith(FACT_TYPE_PREFIX)) {
    return 'fact';
  }
  return 'other';
};

/** `component_behavior` → `Component behavior`. Types are data, so they are not translated. */
const toSentenceCase = (value: string): string => {
  const words = value.replace(/[._]+/g, ' ').trim();
  return words.length > 0 ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : value;
};

/** The name of a type inside its group: `fact.component_behavior` → `Component behavior`. */
export const getKiTypeLabel = (type: string): string => {
  if (type === UNTYPED_KI_TREE_TYPE) {
    return untypedLabel;
  }
  const groupId = getKiTypeGroupId(type);
  const prefix = groupId !== undefined ? getGroupConfig(groupId).prefix : '';
  const name = type.slice(prefix.length);
  return toSentenceCase(name.length > 0 ? name : type);
};

const typeEncoder = new TextEncoder();

/**
 * The tree row of a stored `type`, read the way the list reads it. A document opened on its own
 * comes back as stored, so its type can be a list, null or another value. A list is placed under
 * its lowest type; a missing, empty or over-long type puts the document under "No type".
 */
export const getKiTreeType = (type: unknown): string => {
  const types = (Array.isArray(type) ? type : [type]).filter(
    (value): value is string => typeof value === 'string'
  );
  const lowest = types.length > 0 ? [...types].sort()[0] : undefined;
  return lowest === undefined ||
    lowest.length === 0 ||
    typeEncoder.encode(lowest).length > MAX_KI_TYPE_FILTER_LENGTH
    ? UNTYPED_KI_TREE_TYPE
    : lowest;
};

/** Where a type sits in the tree, such as `Entities` / `Service`. Undefined for relationships. */
export const getKiTypePath = (
  type: unknown
): { groupLabel: string; typeLabel: string } | undefined => {
  const groupId = getKiTypeGroupId(getKiTreeType(type));
  if (groupId === undefined) {
    return undefined;
  }
  return {
    groupLabel: getKiTypeGroupLabel(groupId),
    typeLabel: getKiTypeLabel(getKiTreeType(type)),
  };
};

export interface KiTypeGroupType {
  type: string;
  label: string;
  count: number;
}

export interface KiTypeGroup {
  id: KiTypeGroupId;
  label: string;
  description: string;
  /** Documents in all of the group's types. */
  count: number;
  types: KiTypeGroupType[];
}

interface BuildKiTypeGroupsArgs {
  typeCounts: readonly KiTypeCount[];
  /** Types in the order the dreaming config lists them. Other types follow, A to Z. */
  typeOrder?: readonly string[];
  /** Documents without a filterable type. They get a "No type" row, last in "Other types". */
  untypedCount?: number;
}

/**
 * The groups of the tree with their types. Types without documents and groups without types are
 * left out, so the tree never shows an empty row.
 */
export const buildKiTypeGroups = ({
  typeCounts,
  typeOrder = [],
  untypedCount = 0,
}: BuildKiTypeGroupsArgs): KiTypeGroup[] => {
  const position = new Map(typeOrder.map((type, index) => [type, index]));
  const compareTypes = (a: KiTypeGroupType, b: KiTypeGroupType): number => {
    const positionA = position.get(a.type) ?? Number.MAX_SAFE_INTEGER;
    const positionB = position.get(b.type) ?? Number.MAX_SAFE_INTEGER;
    if (positionA !== positionB) {
      return positionA - positionB;
    }
    return a.label.localeCompare(b.label) || a.type.localeCompare(b.type);
  };

  return KI_TYPE_GROUPS.flatMap(({ id, label, description }) => {
    const types = typeCounts
      .filter(({ type, count }) => count > 0 && getKiTypeGroupId(type) === id)
      .map(({ type, count }) => ({ type, count, label: getKiTypeLabel(type) }))
      .sort(compareTypes);
    if (id === 'other' && untypedCount > 0) {
      types.push({ type: UNTYPED_KI_TREE_TYPE, count: untypedCount, label: untypedLabel });
    }
    const count = types.reduce((sum, type) => sum + type.count, 0);
    return types.length > 0 ? [{ id, label, description, count, types }] : [];
  });
};

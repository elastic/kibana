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
  const groupId = getKiTypeGroupId(type);
  const prefix = groupId !== undefined ? getGroupConfig(groupId).prefix : '';
  const name = type.slice(prefix.length);
  return toSentenceCase(name.length > 0 ? name : type);
};

/** Where a type sits in the tree, such as `Entities` / `Service`. Undefined for relationships. */
export const getKiTypePath = (
  type: string | undefined
): { groupLabel: string; typeLabel: string } | undefined => {
  if (type === undefined || type.length === 0) {
    return undefined;
  }
  const groupId = getKiTypeGroupId(type);
  if (groupId === undefined) {
    return undefined;
  }
  return { groupLabel: getKiTypeGroupLabel(groupId), typeLabel: getKiTypeLabel(type) };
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
  /** False when the AI index does not learn entities: the Entities group is left out. */
  showEntities: boolean;
  /** Types in the order the dreaming config lists them. Other types follow, A to Z. */
  typeOrder?: readonly string[];
}

/**
 * The groups of the tree with their types. Types without documents and groups without types are
 * left out, so the tree never shows an empty row.
 */
export const buildKiTypeGroups = ({
  typeCounts,
  showEntities,
  typeOrder = [],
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
    if (id === 'entity' && !showEntities) {
      return [];
    }
    const types = typeCounts
      .filter(({ type, count }) => count > 0 && getKiTypeGroupId(type) === id)
      .map(({ type, count }) => ({ type, count, label: getKiTypeLabel(type) }))
      .sort(compareTypes);
    const count = types.reduce((sum, type) => sum + type.count, 0);
    return types.length > 0 ? [{ id, label, description, count, types }] : [];
  });
};

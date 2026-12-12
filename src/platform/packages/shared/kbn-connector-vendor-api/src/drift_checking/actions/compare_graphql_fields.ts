/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { GraphQLNamedType, GraphQLSchema, GraphQLType } from 'graphql';
import { getNamedType, isEnumType, isInterfaceType, isObjectType, isUnionType } from 'graphql';
import {
  deprecationReasonOf,
  fieldsOf,
  membersOf,
  rootFieldOf,
  schemaOf,
} from '../graphql/graphql_schema';
import type { GraphQLRootField } from '../graphql/graphql_schema';
import { aliasesOf, conditionsOf, resolvePaths } from '../graphql/resolve_graphql_field_use';

const describeType = (type: GraphQLType): string => String(type);

const kindOf = (type: GraphQLNamedType): string =>
  isEnumType(type)
    ? 'enum'
    : isUnionType(type)
      ? 'union'
      : isInterfaceType(type)
        ? 'interface'
        : isObjectType(type)
          ? 'object'
          : 'scalar';

// How the type of a field an action reads changed: its shape, kind and what it can be, not just
// its name, since a new enum value or union member leaves the type's name as it was.
const changesOfType = (
  [was, is]: readonly [GraphQLType, GraphQLType],
  [before, after]: readonly [GraphQLSchema, GraphQLSchema]
): string[] => {
  const changes: string[] = [];
  const [from, to] = [describeType(was), describeType(is)];
  if (from !== to) {
    changes.push(from === `${to}!` ? 'can now be null' : `type ${from} → ${to}`);
  }
  const [wasNamed, isNamed] = [getNamedType(was), getNamedType(is)];
  if (wasNamed.name !== isNamed.name) {
    return changes;
  }
  if (kindOf(wasNamed) !== kindOf(isNamed)) {
    changes.push(`now ${kindOf(isNamed)}, was ${kindOf(wasNamed)}`);
    return changes;
  }
  const [previous, latest] = [membersOf(before, wasNamed), membersOf(after, isNamed)];
  const noun = isEnumType(isNamed) ? 'enum value' : 'type';
  const added = latest.filter((member) => !previous.includes(member));
  const removed = previous.filter((member) => !latest.includes(member));
  if (added.length > 0) {
    changes.push(`${noun}${added.length > 1 ? 's' : ''} added: ${added.join(', ')}`);
  }
  if (removed.length > 0) {
    changes.push(`${noun}${removed.length > 1 ? 's' : ''} removed: ${removed.join(', ')}`);
  }
  return changes;
};

/**
 * The response fields an action reads from a root field whose schema differs between the
 * committed snapshot and the latest schema, with what changed, as `compareFields` reports them.
 * The root field's own type is compared too, as what a handler reads from the result of
 * `items` depends on whether that is a list.
 */
export const compareGraphQLFields = (
  beforeSdl: string,
  afterSdl: string,
  rootField: GraphQLRootField,
  fields: readonly string[],
  aliased?: readonly string[],
  selectedConditions?: readonly string[]
): Array<{ field: string; changes: string[] }> => {
  const before = schemaOf(beforeSdl);
  const after = schemaOf(afterSdl);
  const [was, is] = [rootFieldOf(before, rootField), rootFieldOf(after, rootField)];
  if (!was || !is) {
    return [];
  }
  const aliases = aliasesOf(aliased);
  const conditions = conditionsOf(selectedConditions);
  const rootChanges = fields.length > 0 ? changesOfType([was.type, is.type], [before, after]) : [];
  return [
    ...(rootChanges.length > 0 ? [{ field: rootField.path, changes: rootChanges }] : []),
    ...fields.flatMap((field) => {
      const changes = resolvePaths(before, was.type, field, false, aliases, conditions).flatMap(
        (previous) => {
          if (!previous.coordinate || !previous.parent || !previous.field) {
            return [];
          }
          const latestParent = after.getType(previous.parent.name);
          const latest = latestParent ? fieldsOf(latestParent)[previous.field] : undefined;
          if (!latest) {
            return ['not in the latest spec'];
          }
          const found = changesOfType([previous.type, latest.type], [before, after]);
          const wasField = fieldsOf(previous.parent)[previous.field];
          if (
            deprecationReasonOf(latest) !== undefined &&
            deprecationReasonOf(wasField) === undefined
          ) {
            found.push('deprecated');
          }
          return found;
        }
      );
      const unique = [...new Set(changes)];
      return unique.length > 0 ? [{ field, changes: unique }] : [];
    }),
  ];
};

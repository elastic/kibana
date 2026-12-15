/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { GraphQLNamedType, GraphQLSchema, GraphQLType } from 'graphql';
import {
  getNamedType,
  isAbstractType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isListType,
  isNonNullType,
  isObjectType,
  isScalarType,
  isUnionType,
} from 'graphql';
import {
  argsOf,
  fieldsOf,
  outputTypesFrom,
  rootFieldOf,
  rootTypeOf,
  schemaOf,
} from './graphql_schema';
import type { GraphQLRootField } from './graphql_schema';
import type { RecordedFieldUse } from '../../record_connectors/record/recorded_field_use';
import { within } from '../../shared/common/field_path';
import type { SpecChange } from '../drift_types';

/**
 * What an action does with a GraphQL root field, by schema coordinate (`Item.name`,
 * `Query.items(limit:)`), resolved from its recorded field use.
 */
export interface GraphQLFieldUse {
  /** The fields it reads. */
  readonly read: readonly string[];
  /**
   * The fields it passes along as they are: those the query selects under what it copies or
   * returns. Without a recorded selection, the types it reaches there too.
   */
  readonly passed: readonly string[];
  /** The enums and other non-scalar types of the fields it reads or passes along. */
  readonly types: readonly string[];
  /** The fields its queries select, whether or not the handler reads them. */
  readonly selectedFields: readonly string[];
  /** The arguments and input fields it sends. */
  readonly sent: readonly string[];
  /** The input types and enums of what it sends. */
  readonly sentTypes: readonly string[];
  /** The enum values it sends, as `State.OPEN`. */
  readonly sentValues: readonly string[];
  /** The arguments, by coordinate, that some selection of their field leaves out. */
  readonly omitted: readonly string[];
}

const unwrap = (type: GraphQLType): GraphQLType => (isNonNullType(type) ? type.ofType : type);

interface Resolved {
  /** The type at the path, wrappers and all. */
  readonly type: GraphQLType;
  /** The coordinate of the last field on the path, if it ended on one. */
  readonly coordinate?: string;
  /** The type that field is on, and the field, to compare across schemas. */
  readonly parent?: GraphQLNamedType;
  readonly field?: string;
  /** The names of the fields the path went through, without the list elements it steps into. */
  readonly selectionPath: string;
}

// `items/label=items/name` pairs: where the response key a handler reads is another field's name.
// Calls of one action may alias a key to different fields, so a key has all of them.
export const aliasesOf = (
  aliased: readonly string[] = []
): ReadonlyMap<string, readonly string[]> => {
  const aliases = new Map<string, string[]>();
  for (const entry of aliased) {
    const [responsePath, name] = entry.split('=');
    if (name === undefined) {
      continue;
    }
    const names = aliases.get(responsePath) ?? [];
    if (!names.includes(name)) {
      names.push(name);
    }
    aliases.set(responsePath, names);
  }
  return aliases;
};

// `items/name=Item` pairs: the type condition of the fragment a selected field is under, or none
// (`items/name=`). Calls of one action may select a field under several, so a path has all of them.
export const conditionsOf = (
  conditions: readonly string[] = []
): ReadonlyMap<string, readonly string[]> => {
  const byPath = new Map<string, string[]>();
  for (const entry of conditions) {
    const separator = entry.lastIndexOf('=');
    if (separator < 0) {
      continue;
    }
    const path = entry.slice(0, separator);
    byPath.set(path, [...(byPath.get(path) ?? []), entry.slice(separator + 1)]);
  }
  return byPath;
};

// Whether a query that selected a field under these type conditions selected it on `owner`. A
// field under no condition, or one recorded before conditions were, is selected on every type.
const selectedOn = (
  schema: GraphQLSchema,
  owner: GraphQLNamedType,
  conditions: readonly string[] | undefined
): boolean =>
  conditions === undefined ||
  conditions.some((condition) => {
    if (condition === '' || condition === owner.name) {
      return true;
    }
    const type = schema.getType(condition);
    return isAbstractType(type) && isObjectType(owner) && schema.isSubType(type, owner);
  });

// Follows a field use path (`items/name`, array elements as `items`) from a type, to each field
// it can mean.
export const resolvePaths = (
  schema: GraphQLSchema,
  start: GraphQLType,
  path: string,
  // Selection paths name fields only, so lists are stepped into by themselves.
  unwrapLists = false,
  // Read paths go by the keys of the response, which are aliases where the query gave one.
  aliases?: ReadonlyMap<string, readonly string[]>,
  // The type conditions each selected field is under, by selection path.
  conditions?: ReadonlyMap<string, readonly string[]>
): Resolved[] => {
  const segments = path === '' ? [] : path.split('/');
  const walk = (resolved: Resolved, index: number, responsePath: string): Resolved[] => {
    if (index === segments.length) {
      return [resolved];
    }
    const segment = segments[index];
    let current = unwrap(resolved.type);
    // An array element is `items` only while the type is a list, so a field of that name isn't.
    if (isListType(current) && segment === 'items' && !unwrapLists) {
      return walk(
        { type: current.ofType, selectionPath: resolved.selectionPath },
        index + 1,
        responsePath
      );
    }
    while (unwrapLists && isListType(current)) {
      current = unwrap(current.ofType);
    }
    const named = getNamedType(current);
    // A query selects fields of an interface's or union's types under fragments, and the path
    // doesn't say which.
    const candidates = isUnionType(named)
      ? named.getTypes()
      : isInterfaceType(named)
        ? [named, ...schema.getPossibleTypes(named)]
        : [named];
    const keyPath = responsePath ? `${responsePath}/${segment}` : segment;
    // Every type that has the field and the query selects it on: two union members can both
    // have `name`, and a query can select it on one of them or on both.
    return (aliases?.get(keyPath) ?? [segment]).flatMap((name) => {
      const selectionPath = resolved.selectionPath ? `${resolved.selectionPath}/${name}` : name;
      const owners = candidates.filter((candidate) => Object.hasOwn(fieldsOf(candidate), name));
      const selected = owners.filter((owner) =>
        selectedOn(schema, owner, conditions?.get(selectionPath))
      );
      // Conditions naming no type that has the field are from another schema; keep them all.
      return (selected.length > 0 ? selected : owners).flatMap((owner) =>
        walk(
          {
            type: fieldsOf(owner)[name].type,
            coordinate: `${owner.name}.${name}`,
            parent: owner,
            field: name,
            selectionPath,
          },
          index + 1,
          keyPath
        )
      );
    });
  };
  return walk({ type: start, selectionPath: '' }, 0, '');
};

const resolvePath = (...args: Parameters<typeof resolvePaths>): Resolved | undefined =>
  resolvePaths(...args)[0];

/** Resolves the field use an action recorded for a root field to schema coordinates. */
export const resolveGraphQLFieldUse = (
  sdl: string,
  rootField: GraphQLRootField,
  use: RecordedFieldUse
): GraphQLFieldUse | undefined => {
  const schema = schemaOf(sdl);
  const field = rootFieldOf(schema, rootField);
  const rootType = rootTypeOf(schema, rootField.method);
  if (!field || !rootType) {
    return undefined;
  }
  const aliases = aliasesOf(use.aliased);
  const conditions = conditionsOf(use.conditions);
  const withCoordinate = (path: string) =>
    resolvePaths(schema, field.type, path, false, aliases, conditions).filter(
      ({ coordinate }) => coordinate
    );
  const resolvedRead = use.read.flatMap(withCoordinate);
  // A GraphQL response has only the fields the query selects, so those are what passes along.
  const selected = (use.selected ?? []).flatMap((path) =>
    resolvePaths(schema, field.type, path, true, undefined, conditions).flatMap((resolved) =>
      resolved.coordinate ? [{ path, ...resolved }] : []
    )
  );
  const passedPaths = [...use.copied, ...use.returned];
  const resolvedPassed = passedPaths.flatMap((path) =>
    resolvePaths(schema, field.type, path, false, aliases, conditions).flatMap((resolved) => {
      const prefix = resolved.selectionPath;
      const under = selected.filter((candidate) => prefix === '' || within(candidate.path, prefix));
      return [...(resolved.coordinate ? [resolved] : []), ...under];
    })
  );
  // Without a recorded selection, everything the passed types reach could be in the response.
  const reached =
    use.selected === undefined
      ? passedPaths.flatMap((path) =>
          resolvePaths(schema, field.type, path, false, aliases, conditions).flatMap((resolved) =>
            [...outputTypesFrom(schema, getNamedType(resolved.type))].filter(
              (name) => !isScalarType(schema.getType(name))
            )
          )
        )
      : [];
  // `''` is the root field itself, read where its result is a scalar.
  const read = [
    ...resolvedRead.flatMap(({ coordinate }) => (coordinate ? [coordinate] : [])),
    ...(use.read.includes('') ? [`${rootType.name}.${rootField.path}`] : []),
  ];
  const passed = [
    ...resolvedPassed.flatMap(({ coordinate }) => (coordinate ? [coordinate] : [])),
    ...reached,
  ];
  // Scalars have no fields or values of their own to change.
  const types = [...resolvedRead, ...resolvedPassed]
    .map(({ type }) => getNamedType(type))
    .filter((named) => !isScalarType(named))
    .map(({ name }) => name);
  const selectedFields = selected.flatMap(({ coordinate }) => (coordinate ? [coordinate] : []));
  // What an argument, or an input field inside it, is, for the arguments of the root field and,
  // as `items/updates(limit:)`, of the fields below it.
  const argumentsType = new Map(field.args.map((arg) => [arg.name, arg.type]));
  const resolveSent = (path: string): { type: GraphQLType; coordinate?: string } | undefined => {
    const nested = /^(.+?)\((\w+):\)(?:\/(.*))?$/.exec(path);
    if (nested) {
      const [, fieldPath, argName, rest] = nested;
      const owner = resolvePath(schema, field.type, fieldPath, true);
      const ownerField =
        owner?.parent && owner.field ? fieldsOf(owner.parent)[owner.field] : undefined;
      const arg = argsOf(ownerField).find(({ name }) => name === argName);
      if (!owner?.parent || !arg) {
        return undefined;
      }
      const coordinate = `${owner.parent.name}.${owner.field}(${argName}:)`;
      return rest === undefined
        ? { type: arg.type, coordinate }
        : resolvePath(schema, arg.type, rest);
    }
    const [argName, ...rest] = path.split('/');
    const argType = argumentsType.get(argName);
    if (argType === undefined) {
      return undefined;
    }
    return rest.length === 0
      ? { type: argType, coordinate: `${rootType.name}.${rootField.path}(${argName}:)` }
      : resolvePath(schema, argType, rest.join('/'));
  };
  const sent: string[] = [];
  const sentTypes: string[] = [];
  for (const path of use.sent ?? []) {
    const resolved = resolveSent(path);
    if (resolved?.coordinate) {
      sent.push(resolved.coordinate);
    }
    if (resolved) {
      const named = getNamedType(resolved.type);
      if (isInputObjectType(named) || isEnumType(named)) {
        sentTypes.push(named.name);
      }
    }
  }
  // The strings sent at a path whose type is an enum, when they are values of it.
  const sentValues = (use.values ?? []).flatMap((entry) => {
    const separator = entry.indexOf('=');
    const resolved = resolveSent(entry.slice(0, separator));
    const named = resolved ? getNamedType(resolved.type) : undefined;
    const value = entry.slice(separator + 1);
    return isEnumType(named) && named.getValue(value) ? [`${named.name}.${value}`] : [];
  });
  // The arguments a selection of a field leaves out, by what each selection recorded sending.
  const omitted = (use.occurrences ?? []).flatMap((occurrence) => {
    const [, fieldPath, argumentNames] = /^(.*)\((.*)\)$/.exec(occurrence) ?? [];
    if (argumentNames === undefined) {
      return [];
    }
    const present = argumentNames.split(',');
    const selection =
      fieldPath === '' ? undefined : resolvePath(schema, field.type, fieldPath, true);
    const owner =
      fieldPath === ''
        ? { coordinate: `${rootType.name}.${rootField.path}`, args: field.args }
        : selection?.parent && selection.field
          ? {
              coordinate: `${selection.parent.name}.${selection.field}`,
              args: argsOf(fieldsOf(selection.parent)[selection.field]),
            }
          : undefined;
    return (owner?.args ?? [])
      .filter(({ name }) => !present.includes(name))
      .map(({ name }) => `${owner?.coordinate}(${name}:)`);
  });
  const unique = (values: readonly string[]) => [...new Set(values)].sort();
  return {
    read: unique(read),
    passed: unique(passed),
    types: unique(types),
    selectedFields: unique(selectedFields),
    sent: unique(sent),
    sentTypes: unique(sentTypes),
    sentValues: unique(sentValues),
    omitted: unique(omitted),
  };
};

/** Whether an action uses what a GraphQL change's coordinate names. */
export const usesCoordinate = (
  use: GraphQLFieldUse,
  { id, coordinate }: Pick<SpecChange, 'id' | 'coordinate'>
): boolean => {
  if (coordinate === undefined) {
    return false;
  }
  // An enum value is no field; it concerns the actions sending or getting that enum.
  const [typeName] = coordinate.split('.');
  const isEnumValue = id.includes('enum-value');
  if (id === 'request-property-enum-value-deprecated') {
    // Whether it is the value that was sent, not just the enum
    return use.sentValues.includes(coordinate);
  }
  if (id.startsWith('request-') || id.startsWith('new-')) {
    return use.sent.includes(coordinate) || (isEnumValue && use.sentTypes.includes(typeName));
  }
  return (
    use.read.includes(coordinate) ||
    use.passed.includes(coordinate) ||
    use.passed.includes(typeName) ||
    (isEnumValue && use.types.includes(typeName)) ||
    // What a union or an interface is has the type itself as its coordinate.
    (!coordinate.includes('.') && use.types.includes(coordinate)) ||
    // A deprecated field is one the query selects, whether or not the handler reads it, and
    // removing it later makes the whole query invalid.
    (id.endsWith('deprecated') && use.selectedFields.includes(coordinate))
  );
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  findSchemaChanges,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
} from 'graphql';
import type { ChangeKind, SpecChange } from '../drift_types';
import { operationLabel } from '../../shared/common/matched_operation';
import type { GraphQLRootField } from './graphql_schema';
import {
  argsOf,
  deprecationReasonOf,
  fieldsOf,
  inputTypesOf,
  membersOf,
  outputTypesFrom,
  rootFieldOf,
  rootTypeOf,
  schemaOf,
} from './graphql_schema';

// `Field Item.name changed type …`, `Query.items(limit:) has …`, `Enum value State.C was …`.
const COORDINATE = /\b([A-Za-z_]\w*)\.([A-Za-z_]\w*)(?:\(([A-Za-z_]\w*):\))?/;

// What a type is, rather than one of its fields, is described without a coordinate, such as
// `Robot was added to union type Owner.`; the type is its coordinate. An interface is compared by
// the types it can be, below, as graphql-js names it only when an existing type starts to
// implement it, and not when a new one does.
const TYPE_CHANGES: Readonly<Record<string, RegExp>> = {
  TYPE_ADDED_TO_UNION: /union type (\w+)\.$/,
  TYPE_REMOVED_FROM_UNION: /union type (\w+)\.$/,
  TYPE_CHANGED_KIND: /^(\w+) changed from/,
};

interface Classified {
  readonly kind: ChangeKind;
  readonly id: string;
  readonly text?: string;
}

// How a change reads in oasdiff's terms, so review, field use and the additions table treat it
// as they treat REST changes: request changes are verified by running the actions, response
// changes by the fields they use.
const classify = (
  type: string,
  side: 'request' | 'response',
  coordinate: string,
  isRootField: boolean,
  wasDeprecated: boolean
): Classified | undefined => {
  switch (type) {
    case 'FIELD_REMOVED':
      if (isRootField) {
        return {
          kind: 'breaking',
          id: wasDeprecated
            ? 'api-path-removed-with-deprecation'
            : 'api-path-removed-without-deprecation',
        };
      }
      return { kind: 'breaking', id: `${side}-property-removed` };
    case 'FIELD_CHANGED_KIND':
    case 'TYPE_CHANGED_KIND':
      return { kind: 'breaking', id: `${side}-property-type-changed` };
    case 'FIELD_ADDED':
      return side === 'response'
        ? {
            kind: 'non-breaking',
            id: 'response-optional-property-added',
            text: `added the optional property \`${coordinate}\` to the response`,
          }
        : undefined;
    case 'REQUIRED_ARG_ADDED':
    case 'REQUIRED_INPUT_FIELD_ADDED':
      return { kind: 'breaking', id: 'new-required-request-property' };
    case 'OPTIONAL_ARG_ADDED':
    case 'OPTIONAL_INPUT_FIELD_ADDED':
      return {
        kind: 'non-breaking',
        id: 'new-optional-request-property',
        text: `added the new optional request property \`${coordinate}\``,
      };
    case 'ARG_REMOVED':
      return { kind: 'breaking', id: 'request-parameter-removed' };
    case 'ARG_CHANGED_KIND':
      return { kind: 'breaking', id: 'request-parameter-type-changed' };
    case 'ARG_DEFAULT_VALUE_CHANGE':
      return { kind: 'breaking', id: 'request-parameter-default-value-changed' };
    case 'VALUE_ADDED_TO_ENUM': {
      const [enumName, value] = coordinate.split('.');
      return side === 'request'
        ? {
            kind: 'non-breaking',
            id: 'request-property-enum-value-added',
            text: `added the new \`${value}\` enum value to the request property \`${enumName}\``,
          }
        : { kind: 'breaking', id: 'response-property-enum-value-added' };
    }
    case 'VALUE_REMOVED_FROM_ENUM':
      return side === 'request'
        ? { kind: 'breaking', id: 'request-property-enum-value-removed' }
        : { kind: 'non-breaking', id: 'response-property-enum-value-removed' };
    case 'TYPE_ADDED_TO_UNION':
      return { kind: 'breaking', id: 'response-property-one-of-added' };
    case 'TYPE_REMOVED_FROM_UNION':
      return { kind: 'non-breaking', id: 'response-property-one-of-removed' };
    default:
      // Removed types and directive changes show through the fields that used them.
      return undefined;
  }
};

/**
 * The changes between two GraphQL schemas, each attributed to the root fields whose request or
 * response reaches what changed, with its schema coordinate. Both are expected to be trimmed to
 * the same root fields, as snapshots are.
 */
export const diffGraphQLSchemas = (
  beforeSdl: string,
  afterSdl: string,
  rootFields: readonly GraphQLRootField[]
): SpecChange[] => {
  const before = schemaOf(beforeSdl);
  const after = schemaOf(afterSdl);
  const roots = rootFields.flatMap((rootField) => {
    const field = rootFieldOf(before, rootField);
    const responses = field ? outputTypesFrom(before, getNamedType(field.type)) : new Set<string>();
    return field
      ? [
          {
            ...rootField,
            typeName: rootTypeOf(before, rootField.method)?.name,
            operation: operationLabel({ method: rootField.method, path: rootField.path }),
            responses,
            requests: inputTypesOf(before, field, responses),
          },
        ]
      : [];
  });
  const changes: SpecChange[] = [];
  const add = (
    kind: ChangeKind,
    id: string,
    text: string,
    coordinate: string,
    operations: readonly string[]
  ) => {
    for (const operation of operations) {
      changes.push({ kind, id, text, operation, coordinate });
    }
  };

  const operationsOf = (reaching: readonly (typeof roots)[number][]) =>
    reaching.map(({ operation }) => operation);

  for (const { type, description } of findSchemaChanges(before, after)) {
    const changedType = TYPE_CHANGES[type]?.exec(description)?.[1];
    if (changedType !== undefined) {
      const classified = classify(type, 'response', changedType, false, false);
      if (classified) {
        add(
          classified.kind,
          classified.id,
          classified.text ?? description,
          changedType,
          operationsOf(roots.filter(({ responses }) => responses.has(changedType)))
        );
      }
      continue;
    }
    const [, typeName, fieldName, argName] = description.match(COORDINATE) ?? [];
    if (typeName === undefined) {
      continue;
    }
    const coordinate = `${typeName}.${fieldName}${argName ? `(${argName}:)` : ''}`;
    const rootOf = roots.find((root) => root.typeName === typeName && root.path === fieldName);
    const beforeType = before.getType(typeName) ?? after.getType(typeName);
    const requestRoots = roots.filter((root) => root.requests.has(typeName));
    const responseRoots = roots.filter((root) => root.responses.has(typeName));
    // Where the change is: a root field's own type is the response and its arguments the request;
    // the arguments of the fields below it are sent with the response they are selected for; input
    // types are only sent; an enum may be sent and returned, and each is a change of its own.
    const sides: Array<{ side: 'request' | 'response'; operations: string[] }> = rootOf
      ? [{ side: argName === undefined ? 'response' : 'request', operations: [rootOf.operation] }]
      : argName !== undefined
        ? [{ side: 'request', operations: operationsOf(responseRoots) }]
        : beforeType !== undefined && isInputObjectType(beforeType)
          ? [{ side: 'request', operations: operationsOf(requestRoots) }]
          : beforeType !== undefined && isEnumType(beforeType) && requestRoots.length > 0
            ? [
                { side: 'request', operations: operationsOf(requestRoots) },
                ...(responseRoots.length > 0
                  ? [{ side: 'response' as const, operations: operationsOf(responseRoots) }]
                  : []),
              ]
            : [{ side: 'response', operations: operationsOf(responseRoots) }];
    const wasDeprecated =
      rootOf !== undefined && deprecationReasonOf(rootFieldOf(before, rootOf)) !== undefined;
    for (const { side, operations } of sides) {
      const classified = classify(
        type,
        side,
        coordinate,
        rootOf !== undefined && argName === undefined,
        wasDeprecated
      );
      if (classified) {
        add(classified.kind, classified.id, classified.text ?? description, coordinate, operations);
      }
    }
  }

  // An interface can be a new type when one starts to implement it, which widens what a response
  // returning the interface holds; the interface, not the implementing type, is what changed.
  for (const typeName of new Set(roots.flatMap(({ responses }) => [...responses]))) {
    const [was, is] = [before.getType(typeName), after.getType(typeName)];
    if (!isInterfaceType(was) || !isInterfaceType(is)) {
      continue;
    }
    const [previous, latest] = [membersOf(before, was), membersOf(after, is)];
    const operations = operationsOf(roots.filter(({ responses }) => responses.has(typeName)));
    const [added, removed] = [
      latest.filter((name) => !previous.includes(name)),
      previous.filter((name) => !latest.includes(name)),
    ];
    if (added.length > 0) {
      add(
        'breaking',
        'response-property-one-of-added',
        `${added.join(', ')} can now be the interface \`${typeName}\``,
        typeName,
        operations
      );
    }
    if (removed.length > 0) {
      add(
        'non-breaking',
        'response-property-one-of-removed',
        `${removed.join(', ')} can no longer be the interface \`${typeName}\``,
        typeName,
        operations
      );
    }
  }

  // Deprecations, which schema changes don't list: of root fields, fields and arguments.
  for (const root of roots) {
    const field = rootFieldOf(before, root);
    const latest = rootFieldOf(after, root);
    if (!field || !latest) {
      continue;
    }
    const reason = deprecationReasonOf(latest);
    if (reason !== undefined && deprecationReasonOf(field) === undefined) {
      add(
        'deprecation',
        'endpoint-deprecated',
        `the root field \`${root.typeName}.${root.path}\` is deprecated: ${reason}`,
        `${root.typeName}.${root.path}`,
        [root.operation]
      );
    }
    for (const arg of latest.args) {
      const previous = field.args.find(({ name }) => name === arg.name);
      if (previous && arg.deprecationReason && !previous.deprecationReason) {
        const coordinate = `${root.typeName}.${root.path}(${arg.name}:)`;
        add(
          'deprecation',
          'request-property-deprecated',
          `request property \`${coordinate}\` deprecated: ${arg.deprecationReason}`,
          coordinate,
          [root.operation]
        );
      }
    }
  }
  const types = new Set(roots.flatMap(({ responses, requests }) => [...responses, ...requests]));
  for (const typeName of types) {
    const [was, is] = [before.getType(typeName), after.getType(typeName)];
    if (!was || !is) {
      continue;
    }
    if (isEnumType(was) && isEnumType(is)) {
      // An enum may be sent and returned, and a deprecated value concerns both.
      for (const value of is.getValues()) {
        const previous = was.getValue(value.name);
        if (!previous || value.deprecationReason == null || previous.deprecationReason != null) {
          continue;
        }
        const coordinate = `${typeName}.${value.name}`;
        for (const side of ['request', 'response'] as const) {
          add(
            'deprecation',
            `${side}-property-enum-value-deprecated`,
            `${side} property \`${coordinate}\` deprecated: ${value.deprecationReason}`,
            coordinate,
            operationsOf(
              roots.filter((root) =>
                (side === 'request' ? root.requests : root.responses).has(typeName)
              )
            )
          );
        }
      }
      continue;
    }
    const previousFields = fieldsOf(was);
    const isInput = isInputObjectType(is);
    for (const [name, field] of Object.entries(fieldsOf(is))) {
      if (!(name in previousFields)) {
        continue;
      }
      const reason = deprecationReasonOf(field);
      if (reason !== undefined && deprecationReasonOf(previousFields[name]) === undefined) {
        const coordinate = `${typeName}.${name}`;
        add(
          'deprecation',
          isInput ? 'request-property-deprecated' : 'response-property-deprecated',
          `${isInput ? 'request' : 'response'} property \`${coordinate}\` deprecated: ${reason}`,
          coordinate,
          operationsOf(
            roots.filter((root) => (isInput ? root.requests : root.responses).has(typeName))
          )
        );
      }
      // The arguments of a field below the root are sent with the response it is selected for.
      const [latestArgs, previousArgs] = [argsOf(field), argsOf(previousFields[name])];
      for (const arg of latestArgs) {
        const previous = previousArgs.find(({ name: argName }) => argName === arg.name);
        if (previous && arg.deprecationReason && !previous.deprecationReason) {
          const coordinate = `${typeName}.${name}(${arg.name}:)`;
          add(
            'deprecation',
            'request-property-deprecated',
            `request property \`${coordinate}\` deprecated: ${arg.deprecationReason}`,
            coordinate,
            operationsOf(roots.filter((root) => root.responses.has(typeName)))
          );
        }
      }
    }
  }
  return changes;
};

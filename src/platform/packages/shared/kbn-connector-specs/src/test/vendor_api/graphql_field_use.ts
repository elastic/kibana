/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  DocumentNode,
  FieldNode,
  FragmentDefinitionNode,
  OperationDefinitionNode,
  SelectionSetNode,
  ValueNode,
} from 'graphql';
import { Kind, parse } from 'graphql';
import type { FieldUse } from './field_use';
import { recordSentFields, trackFieldUse } from './field_use';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseQuery = (query: string): DocumentNode | undefined => {
  try {
    return parse(query);
  } catch {
    return undefined;
  }
};

// The operation a request runs: the one `operationName` names, or its only one.
const operationOf = (
  document: DocumentNode,
  operationName: unknown
): OperationDefinitionNode | undefined => {
  const operations = document.definitions.filter(
    (definition): definition is OperationDefinitionNode =>
      definition.kind === Kind.OPERATION_DEFINITION
  );
  return typeof operationName === 'string'
    ? operations.find(({ name }) => name?.value === operationName)
    : operations.length === 1
      ? operations[0]
      : undefined;
};

// Records the fields of an argument value as `sent`, through the variables it refers to.
// Records the strings an argument is sent as `values`; the schema says which are enum values.
const recordSentValues = (value: unknown, use: FieldUse, path: string): void => {
  if (typeof value === 'string') {
    use.values.add(`${path}=${value}`);
  } else if (Array.isArray(value)) {
    value.forEach((item) => recordSentValues(item, use, `${path}/items`));
  } else if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) {
      recordSentValues(item, use, `${path}/${key}`);
    }
  }
};

const recordArgument = (
  value: ValueNode,
  variables: Readonly<Record<string, unknown>>,
  use: FieldUse,
  path: string
): void => {
  switch (value.kind) {
    case Kind.VARIABLE:
      recordSentFields(variables[value.name.value], use, path);
      recordSentValues(variables[value.name.value], use, path);
      return;
    case Kind.ENUM:
      use.values.add(`${path}=${value.value}`);
      return;
    case Kind.OBJECT:
      for (const field of value.fields) {
        const fieldPath = `${path}/${field.name.value}`;
        use.sent.add(fieldPath);
        recordArgument(field.value, variables, use, fieldPath);
      }
      return;
    case Kind.LIST:
      if (value.values.length > 0) {
        use.sent.add(`${path}/items`);
      }
      value.values.forEach((item) => recordArgument(item, variables, use, `${path}/items`));
      return;
    default:
      return;
  }
};

interface SelectedField {
  readonly field: FieldNode;
  /** The type condition of the innermost fragment the field is under, if any. */
  readonly condition?: string;
}

// The fields a selection set selects, through inline fragments and fragment spreads, at the
// root of the operation as anywhere below it, with the type condition each is under.
const selectedFieldsOf = (
  selectionSet: SelectionSetNode | undefined,
  fragments: ReadonlyMap<string, FragmentDefinitionNode>,
  condition?: string,
  visited: ReadonlySet<string> = new Set()
): SelectedField[] =>
  (selectionSet?.selections ?? []).flatMap((selection): SelectedField[] => {
    if (selection.kind === Kind.FIELD) {
      return [{ field: selection, ...(condition === undefined ? {} : { condition }) }];
    }
    if (selection.kind === Kind.INLINE_FRAGMENT) {
      return selectedFieldsOf(
        selection.selectionSet,
        fragments,
        selection.typeCondition?.name.value ?? condition,
        visited
      );
    }
    const name = selection.name.value;
    const fragment = fragments.get(name);
    return fragment && !visited.has(name)
      ? selectedFieldsOf(
          fragment.selectionSet,
          fragments,
          fragment.typeCondition.name.value,
          new Set([...visited, name])
        )
      : [];
  });

const fieldsOf = (
  selectionSet: SelectionSetNode | undefined,
  fragments: ReadonlyMap<string, FragmentDefinitionNode>
): FieldNode[] => selectedFieldsOf(selectionSet, fragments).map(({ field }) => field);

const argumentNamesOf = (selection: FieldNode): string =>
  [...new Set((selection.arguments ?? []).map(({ name }) => name.value))].sort().join(',');

interface QueryContext {
  readonly fragments: ReadonlyMap<string, FragmentDefinitionNode>;
  readonly variables: Readonly<Record<string, unknown>>;
  readonly use: FieldUse;
}

/**
 * Records the fields a selection set selects as `selected` paths, by their names. A field selected
 * under an alias is a response key, which is what a handler reads it by, so it is recorded as
 * `aliased` too, and the arguments of fields below the root as `sent`, under the path of the field
 * as `items/updates(limit:)`.
 */
const recordSelection = (
  selectionSet: SelectionSetNode | undefined,
  context: QueryContext,
  path: string,
  responsePath: string
): void => {
  const { fragments, variables, use } = context;
  for (const { field: selection, condition } of selectedFieldsOf(selectionSet, fragments)) {
    const name = selection.name.value;
    if (name.startsWith('__')) {
      continue;
    }
    const key = selection.alias?.value ?? name;
    const fieldPath = path ? `${path}/${name}` : name;
    const keyPath = responsePath ? `${responsePath}/${key}` : key;
    use.selected.add(fieldPath);
    use.conditions.add(`${fieldPath}=${condition ?? ''}`);
    if (key !== name) {
      use.aliased.add(`${keyPath}=${name}`);
    }
    for (const argument of selection.arguments ?? []) {
      const sent = `${fieldPath}(${argument.name.value}:)`;
      use.sent.add(sent);
      recordArgument(argument.value, variables, use, sent);
    }
    use.occurrences.add(`${fieldPath}(${argumentNamesOf(selection)})`);
    recordSelection(selection.selectionSet, context, fieldPath, keyPath);
  }
};

/**
 * Tracks what a handler does with a GraphQL response, per root field the request's query selects:
 * each field's result, under its alias in `data`, gets the field use of that root field, which
 * also records the arguments sent to it. Responses it can't relate to a query are returned as they
 * are.
 */
export const trackGraphQLFieldUse = (
  response: unknown,
  body: unknown,
  fieldUseOf: (field: { readonly method: string; readonly path: string }) => FieldUse
): unknown => {
  if (!isRecord(response) || !isRecord(response.data) || !isRecord(body)) {
    return response;
  }
  const document = typeof body.query === 'string' ? parseQuery(body.query) : undefined;
  const operation = document && operationOf(document, body.operationName);
  if (!operation || operation.operation === 'subscription') {
    return response;
  }
  const variables = isRecord(body.variables) ? body.variables : {};
  const fragments = new Map(
    (document?.definitions ?? []).flatMap((definition) =>
      definition.kind === Kind.FRAGMENT_DEFINITION
        ? [[definition.name.value, definition] as const]
        : []
    )
  );
  const results: Record<string, unknown> = { ...response.data };
  // Scalar and null results can't be wrapped, so reading one is seen on `data`, as a read of the
  // root field itself (the path `''`).
  const scalarRoots = new Map<string, FieldUse>();
  for (const selection of fieldsOf(operation.selectionSet, fragments)) {
    // Introspection fields aren't the vendor's operations.
    if (selection.name.value.startsWith('__')) {
      continue;
    }
    const use = fieldUseOf({ method: operation.operation, path: selection.name.value });
    for (const argument of selection.arguments ?? []) {
      use.sent.add(argument.name.value);
      recordArgument(argument.value, variables, use, argument.name.value);
    }
    use.occurrences.add(`(${argumentNamesOf(selection)})`);
    recordSelection(selection.selectionSet, { fragments, variables, use }, '', '');
    const key = selection.alias?.value ?? selection.name.value;
    if (key in results) {
      const tracked = trackFieldUse(results[key], use);
      if (tracked === results[key]) {
        scalarRoots.set(key, use);
      }
      results[key] = tracked;
    }
  }
  const readRoot = (key: string | symbol) => {
    if (typeof key === 'string') {
      scalarRoots.get(key)?.read.add('');
    }
  };
  const data = new Proxy(results, {
    get(target, key, receiver) {
      readRoot(key);
      return Reflect.get(target, key, receiver);
    },
    has(target, key) {
      readRoot(key);
      return Reflect.has(target, key);
    },
    // A copy of `data` copies the scalars with it.
    ownKeys(target) {
      scalarRoots.forEach((use) => use.read.add(''));
      return Reflect.ownKeys(target);
    },
  });
  return { ...response, data };
};

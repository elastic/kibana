/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { GraphQLSchema } from 'graphql';
import {
  BreakingChangeType,
  buildSchema,
  DangerousChangeType,
  findSchemaChanges,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
} from 'graphql';
import { differenceWith, isEqual } from 'lodash';
import type { SpecChange } from '../drift_types';
import type { ProtocolFormat } from '../../shared/common/manifest';
import { protocolSnapshotFormat } from '../../shared/common/manifest';
import type { OpenRpcMethod } from '../../emulator/protocols/jsonrpc/openrpc';
import { readOpenRpc, readTools } from '../../shared/spec/protocol_sources';
import { isRecord } from '../../emulator/schema/schema_walk';

// As with `oasdiff`'s levels, a response that widens is breaking, as a connector reading it may not
// handle the new value. New optional input is the one dangerous change that can't affect it.
const NON_BREAKING_DANGEROUS = new Set<string>([
  DangerousChangeType.OPTIONAL_ARG_ADDED,
  DangerousChangeType.OPTIONAL_INPUT_FIELD_ADDED,
]);
const BREAKING_TYPES = new Set<string>([
  ...Object.values(BreakingChangeType),
  ...Object.values(DangerousChangeType).filter((type) => !NON_BREAKING_DANGEROUS.has(type)),
]);

const deprecationsOf = (schema: GraphQLSchema): Map<string, string> => {
  const deprecated = new Map<string, string>();
  for (const type of Object.values(schema.getTypeMap())) {
    if (isObjectType(type) || isInterfaceType(type) || isInputObjectType(type)) {
      for (const field of Object.values(type.getFields())) {
        if (field.deprecationReason) {
          deprecated.set(`${type.name}.${field.name}`, field.deprecationReason);
        }
        for (const arg of 'args' in field ? field.args : []) {
          if (arg.deprecationReason) {
            deprecated.set(`${type.name}.${field.name}(${arg.name})`, arg.deprecationReason);
          }
        }
      }
    }
    if (isEnumType(type)) {
      for (const value of type.getValues()) {
        if (value.deprecationReason) {
          deprecated.set(`${type.name}.${value.name}`, value.deprecationReason);
        }
      }
    }
  }
  return deprecated;
};

// Enums a response can hold, as opposed to those only a request sends.
const outputEnumsOf = (schema: GraphQLSchema): Set<string> => {
  const enums = new Set<string>();
  for (const type of Object.values(schema.getTypeMap())) {
    if (isObjectType(type) || isInterfaceType(type)) {
      for (const field of Object.values(type.getFields())) {
        const returned = getNamedType(field.type);
        if (isEnumType(returned)) {
          enums.add(returned.name);
        }
      }
    }
  }
  return enums;
};

const ENUM_VALUE_ADDED = /^Enum value (\w+)\.\w+ was added\.$/;

const diffGraphQL = (base: string, current: string): SpecChange[] => {
  const before = buildSchema(base, { assumeValidSDL: true });
  const after = buildSchema(current, { assumeValidSDL: true });
  const outputEnums = outputEnumsOf(before);
  const isBreaking = ({ type, description }: { type: string; description: string }): boolean => {
    if (type !== DangerousChangeType.VALUE_ADDED_TO_ENUM) {
      return BREAKING_TYPES.has(type);
    }
    // A value an input-only enum gains widens what the connector may send, not what it handles.
    const [, enumName] = ENUM_VALUE_ADDED.exec(description) ?? [];
    return enumName === undefined || outputEnums.has(enumName);
  };
  const changes = findSchemaChanges(before, after).map((change): SpecChange => ({
    kind: isBreaking(change) ? 'breaking' : 'non-breaking',
    id: change.type,
    text: change.description,
  }));
  const wasDeprecated = deprecationsOf(before);
  const deprecations = [...deprecationsOf(after)]
    .filter(([name]) => !wasDeprecated.has(name))
    .map(([name, reason]): SpecChange => ({
      kind: 'deprecation',
      id: 'DEPRECATION_ADDED',
      text: `${name} is deprecated: ${reason}`,
    }));
  return [...changes, ...deprecations];
};

type SchemaDirection = 'input' | 'output';

// Undefined when the schema doesn't constrain it.
const typesOf = (schema: Record<string, unknown>): string[] | undefined => {
  const types = [schema.type].flat().filter((type): type is string => typeof type === 'string');
  return types.length > 0 ? types : undefined;
};

const enumOf = ({ enum: values }: Record<string, unknown>): unknown[] | undefined =>
  Array.isArray(values) ? values : undefined;

const stringsOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const COMBINATORS = ['oneOf', 'anyOf', 'allOf'] as const;

const COMPARED_KEYWORDS = new Set<string>([
  'type',
  'enum',
  'required',
  'properties',
  'items',
  ...COMBINATORS,
]);

// MCP tools and JSON-RPC methods are compared alike; their rule ids say which they are.
type SchemaProtocol = 'mcp' | 'jsonrpc';

const diffSchema = (
  base: unknown,
  current: unknown,
  direction: SchemaDirection,
  at: string,
  report: (kind: SpecChange['kind'], id: string, text: string) => void,
  protocol: SchemaProtocol
): void => {
  if (!isRecord(base) || !isRecord(current)) {
    if (!isEqual(base, current)) {
      report('breaking', `${protocol}-${direction}-schema-changed`, `${at} changed`);
    }
    return;
  }
  // Input narrows and output widens in what a connector has to handle.
  const compareValues = (
    keyword: string,
    before: unknown[] | undefined,
    after: unknown[] | undefined
  ) => {
    if (before === undefined && after === undefined) {
      return;
    }
    if (before === undefined || after === undefined) {
      const narrowed = before === undefined;
      const id = `${protocol}-${direction}-${keyword}-changed`;
      if (narrowed === (direction === 'input')) {
        report(
          'breaking',
          id,
          direction === 'input'
            ? `${at} now only takes ${keyword} ${JSON.stringify(after)}`
            : `${at} is no longer limited to ${keyword} ${JSON.stringify(before)}`
        );
      } else {
        report('non-breaking', id, `${at} ${keyword} changed`);
      }
      return;
    }
    const removed = differenceWith(before, after, isEqual);
    const added = differenceWith(after, before, isEqual);
    const risky = direction === 'input' ? removed : added;
    if (risky.length > 0) {
      report(
        'breaking',
        `${protocol}-${direction}-${keyword}-changed`,
        `${at} ${direction === 'input' ? 'no longer takes' : 'can now return'} ${keyword} ${risky
          .map((value) => JSON.stringify(value))
          .join(', ')}`
      );
    } else if (removed.length + added.length > 0) {
      report(
        'non-breaking',
        `${protocol}-${direction}-${keyword}-changed`,
        `${at} ${keyword} changed`
      );
    }
  };
  compareValues('type', typesOf(base), typesOf(current));
  compareValues('enum', enumOf(base), enumOf(current));

  const [requiredBefore, requiredAfter] = [stringsOf(base.required), stringsOf(current.required)];
  // A required input the connector doesn't send, or an output property that may now be missing.
  const [riskyRequired, safeRequired] =
    direction === 'input'
      ? [
          requiredAfter.filter((name) => !requiredBefore.includes(name)),
          requiredBefore.filter((name) => !requiredAfter.includes(name)),
        ]
      : [
          requiredBefore.filter((name) => !requiredAfter.includes(name)),
          requiredAfter.filter((name) => !requiredBefore.includes(name)),
        ];
  riskyRequired.forEach((name) =>
    report(
      'breaking',
      `${protocol}-${direction}-required-changed`,
      `${at}.${String(name)} ${direction === 'input' ? 'is now required' : 'may now be missing'}`
    )
  );
  safeRequired.forEach((name) =>
    report(
      'non-breaking',
      `${protocol}-${direction}-required-changed`,
      `${at}.${String(name)} changed from or to required`
    )
  );

  const [propertiesBefore, propertiesAfter] = [base.properties, current.properties].map((value) =>
    isRecord(value) ? value : {}
  );
  for (const [name, property] of Object.entries(propertiesBefore)) {
    if (name in propertiesAfter) {
      diffSchema(property, propertiesAfter[name], direction, `${at}.${name}`, report, protocol);
    } else {
      report('breaking', `${protocol}-${direction}-property-removed`, `${at}.${name} was removed`);
    }
  }
  for (const name of Object.keys(propertiesAfter).filter((key) => !(key in propertiesBefore))) {
    report('non-breaking', `${protocol}-${direction}-property-added`, `${at}.${name} was added`);
  }
  if (base.items !== undefined || current.items !== undefined) {
    diffSchema(base.items, current.items, direction, `${at}[]`, report, protocol);
  }
  // Branches are compared in order while there are as many; otherwise any change gets a look.
  // So does any change to an input's `oneOf`: an input must match exactly one branch, so widening
  // one can make an input that matched one branch match two, and the server reject it.
  for (const keyword of COMBINATORS) {
    const [before, after] = [base[keyword], current[keyword]];
    const exclusive = keyword === 'oneOf' && direction === 'input';
    if (
      !exclusive &&
      Array.isArray(before) &&
      Array.isArray(after) &&
      before.length === after.length
    ) {
      before.forEach((branch, index) =>
        diffSchema(branch, after[index], direction, `${at} ${keyword}[${index}]`, report, protocol)
      );
    } else if (!isEqual(before, after)) {
      report('breaking', `mcp-${direction}-schema-changed`, `${at} ${keyword} changed`);
    }
  }
  // Bounds, patterns, combinators and so on: not worth a rule each, so any change gets a look.
  const others = new Set(
    [...Object.keys(base), ...Object.keys(current)].filter((key) => !COMPARED_KEYWORDS.has(key))
  );
  for (const keyword of others) {
    if (!isEqual(base[keyword], current[keyword])) {
      report('breaking', `${protocol}-${direction}-schema-changed`, `${at} ${keyword} changed`);
    }
  }
};

const diffMcp = (base: string, current: string): SpecChange[] => {
  const changes: SpecChange[] = [];
  const [before, after] = [readTools(base), readTools(current)];
  for (const tool of before) {
    const report = (kind: SpecChange['kind'], id: string, text: string) =>
      changes.push({ kind, id, text: `${tool.name}: ${text}`, operation: tool.name });
    const latest = after.find(({ name }) => name === tool.name);
    if (!latest) {
      report('breaking', 'mcp-tool-removed', 'the tool was removed');
    } else {
      diffSchema(tool.inputSchema, latest.inputSchema, 'input', 'input', report, 'mcp');
      if (tool.outputSchema !== undefined || latest.outputSchema !== undefined) {
        diffSchema(tool.outputSchema, latest.outputSchema, 'output', 'output', report, 'mcp');
      }
      const [wasReadOnly, isReadOnly] = [tool, latest].map(
        ({ annotations }) => annotations?.readOnlyHint === true
      );
      if (wasReadOnly !== isReadOnly) {
        // Read actions may call only read-only tools, so losing the hint breaks them.
        report(
          wasReadOnly ? 'breaking' : 'non-breaking',
          'mcp-read-only-changed',
          'its readOnlyHint changed'
        );
      }
    }
  }
  return changes;
};

// A method's params as one schema: an object of its named params, or the one that is the whole
// value.
const paramsSchemaOf = (method: OpenRpcMethod): Record<string, unknown> => {
  const { params } = method;
  if (method['x-params-value']) {
    return params[0]?.schema ?? {};
  }
  return {
    type: 'object',
    properties: Object.fromEntries(params.map(({ name, schema }) => [name, schema])),
    required: params.filter(({ required }) => required).map(({ name }) => name),
  };
};

const paramStructureOf = (method: OpenRpcMethod): string =>
  method['x-params-value']
    ? 'value'
    : `${method.paramStructure ?? 'either'}${method['x-params-list'] ? ' or a list' : ''}`;

const diffOpenRpc = (base: string, current: string): SpecChange[] => {
  const changes: SpecChange[] = [];
  const [before, after] = [readOpenRpc(base), readOpenRpc(current)];
  for (const method of before.methods) {
    const report = (kind: SpecChange['kind'], id: string, text: string) =>
      changes.push({ kind, id, text: `${method.name}: ${text}`, operation: method.name });
    const latest = after.methods.find(({ name }) => name === method.name);
    if (!latest) {
      report('breaking', 'jsonrpc-method-removed', 'the method was removed');
      continue;
    }
    if (paramStructureOf(method) !== paramStructureOf(latest)) {
      report('breaking', 'jsonrpc-param-structure-changed', 'how it takes its params changed');
    }
    diffSchema(
      paramsSchemaOf(method),
      paramsSchemaOf(latest),
      'input',
      'params',
      report,
      'jsonrpc'
    );
    if (method.result !== undefined || latest.result !== undefined) {
      diffSchema(
        method.result?.schema,
        latest.result?.schema,
        'output',
        'result',
        report,
        'jsonrpc'
      );
    }
    const [wasReadOnly, isReadOnly] = [method, latest].map((each) => each['x-read-only'] === true);
    if (wasReadOnly !== isReadOnly) {
      // Read actions may call only read-only methods, so losing the mark breaks them.
      report(
        wasReadOnly ? 'breaking' : 'non-breaking',
        'jsonrpc-read-only-changed',
        'whether it only reads changed'
      );
    }
  }
  return changes;
};

/** Classifies how a source's snapshot changed, as `oasdiff changelog` does for OpenAPI. */
export const diffProtocolSnapshots = (
  format: ProtocolFormat,
  base: string,
  current: string
): SpecChange[] => {
  const snapshotFormat = protocolSnapshotFormat(format);
  return snapshotFormat === 'mcp'
    ? diffMcp(base, current)
    : snapshotFormat === 'openrpc'
      ? diffOpenRpc(base, current)
      : diffGraphQL(base, current);
};

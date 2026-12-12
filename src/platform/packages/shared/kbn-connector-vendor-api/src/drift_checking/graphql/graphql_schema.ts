/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { GraphQLField, GraphQLInputField, GraphQLNamedType, GraphQLSchema } from 'graphql';
import {
  getNamedType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
  isUnionType,
} from 'graphql';
import type { MatchedOperation } from '../../shared/common/matched_operation';
import { buildSnapshotSchema } from '../../shared/spec/protocol_sources';
import type { OperationLocation } from '../spec_diff/locate_operation';

/** A GraphQL root field an action calls, as the manifest's named operation records it. */
export type GraphQLRootField = Omit<MatchedOperation, 'source'>;

const schemas = new Map<string, GraphQLSchema>();

// Snapshots are compared field by field for every action, so each is built once.
export const schemaOf = (sdl: string): GraphQLSchema => {
  const schema = schemas.get(sdl) ?? buildSnapshotSchema(sdl);
  schemas.set(sdl, schema);
  return schema;
};

export const rootTypeOf = (schema: GraphQLSchema, method: string) =>
  method === 'mutation' ? schema.getMutationType() : schema.getQueryType();

export const rootFieldOf = (schema: GraphQLSchema, { method, path }: GraphQLRootField) =>
  rootTypeOf(schema, method)?.getFields()[path];

type Fields = Record<string, GraphQLField<unknown, unknown> | GraphQLInputField>;

export const fieldsOf = (type: GraphQLNamedType): Fields =>
  isObjectType(type) || isInterfaceType(type) || isInputObjectType(type) ? type.getFields() : {};

// The named types a type reaches through output fields, union members and implementations.
export const outputTypesFrom = (schema: GraphQLSchema, start: GraphQLNamedType): Set<string> => {
  const seen = new Set<string>();
  const queue = [start];
  for (let type = queue.pop(); type; type = queue.pop()) {
    if (seen.has(type.name)) {
      continue;
    }
    seen.add(type.name);
    if (isObjectType(type) || isInterfaceType(type)) {
      queue.push(...Object.values(type.getFields()).map((field) => getNamedType(field.type)));
    }
    if (isUnionType(type) || isInterfaceType(type)) {
      queue.push(...schema.getPossibleTypes(type));
    }
  }
  return seen;
};

// The named types the arguments of a root field, and of the fields below it, reach through input
// fields: a query sends the arguments of every field it selects.
export const inputTypesOf = (
  schema: GraphQLSchema,
  field: GraphQLField<unknown, unknown>,
  responses: ReadonlySet<string>
): Set<string> => {
  const seen = new Set<string>();
  const queue = field.args.map((arg) => getNamedType(arg.type));
  for (const name of responses) {
    const type = schema.getType(name);
    if (isObjectType(type) || isInterfaceType(type)) {
      for (const below of Object.values(type.getFields())) {
        queue.push(...below.args.map((arg) => getNamedType(arg.type)));
      }
    }
  }
  for (let type = queue.pop(); type; type = queue.pop()) {
    if (!seen.has(type.name)) {
      seen.add(type.name);
      if (isInputObjectType(type)) {
        queue.push(...Object.values(type.getFields()).map((input) => getNamedType(input.type)));
      }
    }
  }
  return seen;
};

export const deprecationReasonOf = (
  field: { readonly deprecationReason?: string | null } | undefined
) => field?.deprecationReason ?? undefined;

export const argsOf = (field: Fields[string] | undefined) =>
  field && 'args' in field ? field.args : [];

/** Where a root field is in the latest schema. */
export const locateGraphQLRootField = (
  sdl: string,
  rootField: GraphQLRootField
): OperationLocation =>
  rootFieldOf(schemaOf(sdl), rootField) ? { status: 'present' } : { status: 'missing' };

// The values of an enum, or the types an interface or a union can be.
export const membersOf = (schema: GraphQLSchema, type: GraphQLNamedType): string[] =>
  isEnumType(type)
    ? type.getValues().map(({ name }) => name)
    : isUnionType(type) || isInterfaceType(type)
      ? schema.getPossibleTypes(type).map(({ name }) => name)
      : [];

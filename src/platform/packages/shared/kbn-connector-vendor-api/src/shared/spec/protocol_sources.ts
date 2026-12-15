/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  DefinitionNode,
  DocumentNode,
  GraphQLNamedType,
  GraphQLObjectType,
  GraphQLSchema,
  IntrospectionQuery,
} from 'graphql';
import {
  buildClientSchema,
  buildSchema,
  DirectiveLocation,
  getNamedType,
  isInputObjectType,
  isAbstractType,
  isInterfaceType,
  isObjectType,
  isSpecifiedDirective,
  isSpecifiedScalarType,
  isUnionType,
  Kind,
  lexicographicSortSchema,
  parse,
  print,
  printSchema,
  visit,
} from 'graphql';
import type { GraphQLSpec } from '../../emulator/protocols/graphql/graphql_protocol';
import type { McpSpec, McpTool } from '../../emulator/protocols/mcp/mcp_protocol';
import type { ProtocolFormat } from '../common/manifest';
import { isMcpToolDefinition, loadMcpTools } from './load_mcp_tools';
import { parseSpecText } from './parse_spec_text';
import { toStableJson } from '../common/stable_json';
import { isRecord } from '../../emulator/schema/schema_walk';

export type ProtocolSpec = GraphQLSpec | McpSpec;

const ROOT_OPERATIONS = ['query', 'mutation', 'subscription'] as const;
type RootOperation = (typeof ROOT_OPERATIONS)[number];

const rootTypeOf = (schema: GraphQLSchema, operation: RootOperation) =>
  operation === 'query'
    ? schema.getQueryType()
    : operation === 'mutation'
      ? schema.getMutationType()
      : schema.getSubscriptionType();

// Vendor schemas apply directives they don't always define; only `@deprecated` matters here.
const normalizeSdl = (sdl: string): string =>
  printSchema(lexicographicSortSchema(buildSchema(sdl, { assumeValidSDL: true })));

const introspectionToSdl = (text: string): string => {
  const parsed: unknown = JSON.parse(text);
  const data = isRecord(parsed) && isRecord(parsed.data) ? parsed.data : parsed;
  if (!isRecord(data) || !isRecord(data.__schema)) {
    throw new Error('The GraphQL source is JSON, but not an introspection result');
  }
  return printSchema(buildClientSchema(data as unknown as IntrospectionQuery));
};

export const readTools = (text: string): McpTool[] => {
  const parsed = parseSpecText(text);
  const holder = isRecord(parsed) && isRecord(parsed.result) ? parsed.result : parsed;
  const tools = isRecord(holder) ? holder.tools : undefined;
  if (!Array.isArray(tools) || !tools.every(isMcpToolDefinition)) {
    throw new Error(
      'The MCP source is not a tools/list result: { tools: [{ name, inputSchema }] }'
    );
  }
  return tools as unknown as McpTool[];
};

export interface LoadProtocolSpecOptions {
  readonly url: string;
  readonly fetchText: (url: string) => Promise<string>;
  readonly format: ProtocolFormat;
  readonly endpoints: readonly string[];
  /** MCP only: tool documents to assemble the server's tools from, instead of reading `url`. */
  readonly tools?: readonly string[];
}

/**
 * Reads a GraphQL or MCP spec from what its source URL serves: SDL or an introspection result, or a
 * `tools/list` result. The URL is only read, so servers that need a request of their own, or
 * credentials, are captured once and served from a file, or, where the vendor publishes a document
 * per tool, assembled from those with `tools`.
 */
export const loadProtocolSpec = async ({
  url,
  fetchText,
  format,
  endpoints,
  tools,
}: LoadProtocolSpecOptions): Promise<ProtocolSpec> => {
  if (format === 'mcp') {
    return {
      format,
      tools: tools
        ? await loadMcpTools({ url, tools, fetchText })
        : readTools(await fetchText(url)),
      endpoints,
    };
  }
  const text = await fetchText(url);
  const sdl = text.trimStart().startsWith('{') ? introspectionToSdl(text) : text;
  return { format, sdl: normalizeSdl(sdl), endpoints };
};

/**
 * A snapshot's schema. Vendor schemas apply directives they don't define, so SDL is built without
 * validating it, as `normalizeSdl` does.
 */
export const buildSnapshotSchema = (sdl: string): GraphQLSchema =>
  buildSchema(sdl, { assumeValidSDL: true });

/** The spec a committed snapshot holds. */
export const parseProtocolSnapshot = (
  format: ProtocolFormat,
  snapshot: string,
  endpoints: readonly string[]
): ProtocolSpec =>
  format === 'mcp'
    ? { format, tools: readTools(snapshot), endpoints }
    : { format, sdl: snapshot, endpoints };

// The types a type's values and arguments can have; implemented interfaces aren't among them.
const referencedTypesOf = (type: GraphQLNamedType): GraphQLNamedType[] => {
  if (isUnionType(type)) {
    return [...type.getTypes()];
  }
  if (isInputObjectType(type)) {
    return Object.values(type.getFields()).map((field) => getNamedType(field.type));
  }
  if (isObjectType(type) || isInterfaceType(type)) {
    return Object.values(type.getFields()).flatMap((field) => [
      getNamedType(field.type),
      ...field.args.map((arg) => getNamedType(arg.type)),
    ]);
  }
  return [];
};

// Where operations can apply a directive; a request using one fails if the snapshot lacks it.
const EXECUTABLE_DIRECTIVE_LOCATIONS = new Set<string>([
  DirectiveLocation.QUERY,
  DirectiveLocation.MUTATION,
  DirectiveLocation.SUBSCRIPTION,
  DirectiveLocation.FIELD,
  DirectiveLocation.FRAGMENT_DEFINITION,
  DirectiveLocation.FRAGMENT_SPREAD,
  DirectiveLocation.INLINE_FRAGMENT,
  DirectiveLocation.VARIABLE_DEFINITION,
]);

// The root fields to keep, by root type name. A schema needs a query root to be valid, so when no
// action queries, the first query field stays.
const keptRootFields = (schema: GraphQLSchema, names: readonly string[]) => {
  const kept = new Map<string, Set<string>>();
  for (const name of names) {
    const [operation, field] = name.split(' ') as [RootOperation, string];
    const root = rootTypeOf(schema, operation);
    if (root?.getFields()[field]) {
      kept.set(root.name, (kept.get(root.name) ?? new Set()).add(field));
    }
  }
  const query = schema.getQueryType();
  if (query && !kept.has(query.name)) {
    const [first] = Object.keys(query.getFields());
    kept.set(query.name, new Set(first === undefined ? [] : [first]));
  }
  return kept;
};

const withoutDescriptions = (document: DocumentNode): DocumentNode =>
  visit(document, {
    enter: (node) =>
      'description' in node && node.description ? { ...node, description: undefined } : undefined,
  });

const projectSdl = (
  sdl: string,
  names: readonly string[],
  namedTypes: readonly string[]
): string => {
  const normalized = normalizeSdl(sdl);
  const schema = buildSchema(normalized, { assumeValidSDL: true });
  const kept = keptRootFields(schema, names);
  const rootNames = new Set(
    ROOT_OPERATIONS.flatMap((operation) => rootTypeOf(schema, operation)?.name ?? [])
  );

  // Kept whole, including a root type a result field reaches, as a selection can use any field.
  const reachable = new Set<string>();
  const expanded = new Set<string>();
  const visitImplemented = (type: GraphQLNamedType) => {
    if (isObjectType(type) || isInterfaceType(type)) {
      type.getInterfaces().forEach((implemented) => visitType(implemented, false));
    }
  };
  // A value typed as an interface can be any type that implements it, but a type implementing an
  // interface doesn't need the others: with Relay's `Node`, that would be most of the schema.
  const visitType = (type: GraphQLNamedType, isValueType = true) => {
    if (isSpecifiedScalarType(type)) {
      return;
    }
    if (!reachable.has(type.name)) {
      reachable.add(type.name);
      visitImplemented(type);
      referencedTypesOf(type).forEach((referenced) => visitType(referenced));
    }
    if (isValueType && isInterfaceType(type) && !expanded.has(type.name)) {
      expanded.add(type.name);
      schema.getPossibleTypes(type).forEach((possible) => visitType(possible));
    }
  };
  const visitRoot = (root: GraphQLObjectType, fields: Set<string>) => {
    const rootFields = root.getFields();
    visitImplemented(root);
    // A root implementing an interface needs the fields it declares, even those unused.
    root
      .getInterfaces()
      .forEach((implemented) =>
        Object.keys(implemented.getFields()).forEach((name) => fields.add(name))
      );
    for (const field of fields) {
      visitType(getNamedType(rootFields[field].type));
      rootFields[field].args.forEach((arg) => visitType(getNamedType(arg.type)));
    }
  };
  for (const [rootName, fields] of kept) {
    const root = schema.getType(rootName);
    if (isObjectType(root)) {
      visitRoot(root, fields);
    }
  }
  // A fragment can name a type the root fields don't reach, such as `... on Card` inside a fragment
  // on `Node`. Naming an interface doesn't call for its implementers, and naming a root type doesn't
  // call for its other fields.
  for (const name of namedTypes) {
    const type = schema.getType(name);
    if (type && !rootNames.has(name)) {
      visitType(type, false);
    }
  }
  // A fragment spread between two abstract types is valid only if they share a possible type, so
  // keep one object of each overlap that isn't already kept. A root type is the last resort, and
  // then keeps only the fields of the interfaces it implements.
  const abstractNamed = namedTypes.flatMap((name) => {
    const type = schema.getType(name);
    return type && isAbstractType(type) ? [type] : [];
  });
  const witnessOrder = (a: GraphQLObjectType, b: GraphQLObjectType) =>
    Number(rootNames.has(a.name)) - Number(rootNames.has(b.name)) || (a.name < b.name ? -1 : 1);
  abstractNamed.forEach((first, index) =>
    abstractNamed.slice(index + 1).forEach((second) => {
      const shared = schema
        .getPossibleTypes(first)
        .filter((possible) => schema.isSubType(second, possible));
      if (shared.some(({ name }) => reachable.has(name) || kept.has(name))) {
        return;
      }
      const [overlap] = [...shared].sort(witnessOrder);
      if (overlap === undefined) {
        return;
      }
      if (rootNames.has(overlap.name)) {
        const fields = new Set<string>();
        kept.set(overlap.name, fields);
        visitRoot(overlap, fields);
      } else {
        visitType(overlap, false);
      }
    })
  );
  const directives = new Set<string>();
  for (const directive of schema.getDirectives()) {
    if (
      !isSpecifiedDirective(directive) &&
      directive.locations.some((location) => EXECUTABLE_DIRECTIVE_LOCATIONS.has(location))
    ) {
      directives.add(directive.name);
      directive.args.forEach((arg) => visitType(getNamedType(arg.type)));
    }
  }

  const definitions = parse(normalized, { noLocation: true }).definitions.flatMap(
    (definition): DefinitionNode[] => {
      if (definition.kind === Kind.SCHEMA_DEFINITION) {
        const operationTypes = definition.operationTypes.filter(
          ({ type }) => kept.has(type.name.value) || reachable.has(type.name.value)
        );
        return [{ ...definition, operationTypes }];
      }
      if (definition.kind === Kind.DIRECTIVE_DEFINITION) {
        return directives.has(definition.name.value) ? [definition] : [];
      }
      if (!('name' in definition) || definition.name === undefined) {
        return [definition];
      }
      const { value: name } = definition.name;
      if (reachable.has(name)) {
        return [definition];
      }
      if (rootNames.has(name)) {
        const fields = kept.get(name);
        return fields && definition.kind === Kind.OBJECT_TYPE_DEFINITION
          ? [
              {
                ...definition,
                fields: definition.fields?.filter((field) => fields.has(field.name.value)),
              },
            ]
          : [];
      }
      return [];
    }
  );
  return `${print(withoutDescriptions({ kind: Kind.DOCUMENT, definitions }))}\n`;
};

const STRIPPED_SCHEMA_KEYWORDS = new Set(['description', 'title', 'examples', '$comment']);
const SCHEMA_NAME_MAPS = new Set([
  'properties',
  'patternProperties',
  '$defs',
  'definitions',
  'dependentSchemas',
  'dependencies',
]);
const LITERAL_SCHEMA_KEYWORDS = new Set(['enum', 'const', 'default', 'dependentRequired']);

// Documentation changes without the contract changing.
const contractOfSchema = (schema: unknown): unknown => {
  if (Array.isArray(schema)) {
    return schema.map(contractOfSchema);
  }
  if (!isRecord(schema)) {
    return schema;
  }
  return Object.fromEntries(
    Object.entries(schema).flatMap(([keyword, value]): Array<[string, unknown]> => {
      if (STRIPPED_SCHEMA_KEYWORDS.has(keyword)) {
        return [];
      }
      if (LITERAL_SCHEMA_KEYWORDS.has(keyword)) {
        return [[keyword, value]];
      }
      if (SCHEMA_NAME_MAPS.has(keyword) && isRecord(value)) {
        return [
          [
            keyword,
            Object.fromEntries(
              Object.entries(value).map(([name, entry]) => [name, contractOfSchema(entry)])
            ),
          ],
        ];
      }
      return [[keyword, contractOfSchema(value)]];
    })
  );
};

// The emulator names an MCP call after its method and tool.
const toolNameOf = (name: string): string => name.replace(/^tools\/call /, '');

const projectTools = (tools: readonly McpTool[], names: readonly string[]): string => {
  const used = new Set(names.map(toolNameOf));
  const projected = tools
    .filter(({ name }) => used.has(name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(({ name, inputSchema, outputSchema, annotations }) => ({
      name,
      inputSchema: contractOfSchema(inputSchema),
      ...(outputSchema === undefined ? {} : { outputSchema: contractOfSchema(outputSchema) }),
      // The diff treats a `false` hint as no hint, so storing it would only churn the snapshot.
      ...(annotations?.readOnlyHint === true ? { annotations: { readOnlyHint: true } } : {}),
    }));
  return toStableJson({ tools: projected });
};

/**
 * What a source's snapshot holds: the operations the connector calls, by name as the emulator names
 * them, and what they reference, without documentation. `namedTypes` are the types GraphQL
 * requests name, which they need to validate against the snapshot.
 */
export const projectProtocolSpec = (
  spec: ProtocolSpec,
  names: readonly string[],
  namedTypes: readonly string[] = []
): string =>
  spec.format === 'mcp' ? projectTools(spec.tools, names) : projectSdl(spec.sdl, names, namedTypes);

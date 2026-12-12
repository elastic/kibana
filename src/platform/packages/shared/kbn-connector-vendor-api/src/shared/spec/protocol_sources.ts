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
import type { McpTool } from '../../emulator/protocols/mcp/mcp_protocol';
import type { OpenRpcDocument, OpenRpcMethod } from '../../emulator/protocols/jsonrpc/openrpc';
import { readOpenRpcDocument } from '../../emulator/protocols/jsonrpc/openrpc';
import type { ProtocolSpec } from '../../emulator/fetch/protocol_spec';
import type { ProtocolFormat } from '../common/manifest';
import { protocolSnapshotFormat } from '../common/manifest';
import { isMcpToolDefinition, loadMcpTools } from './load_mcp_tools';
import { parseSpecText } from './parse_spec_text';
import { toStableJson } from '../common/stable_json';
import { isRecord } from '../../emulator/schema/schema_walk';
import { loadJsonRpcReference } from '../convert/jsonrpc/load_jsonrpc_reference';

export type { ProtocolSpec };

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
  /** JSON-RPC references only: the method pages to convert, relative to `url`. */
  readonly pages?: readonly string[];
}

/** Reads an OpenRPC document from a source or snapshot. */
export const readOpenRpc = (text: string): OpenRpcDocument =>
  readOpenRpcDocument(parseSpecText(text));

/**
 * Reads a GraphQL, MCP or JSON-RPC spec from what its source URL serves: SDL or an introspection
 * result, a `tools/list` result, or an OpenRPC document. The URL is only read, so servers that need
 * a request of their own, or credentials, are captured once and served from a file, or, where the
 * vendor publishes a document per tool, assembled from those with `tools`. A JSON-RPC reference is
 * converted to OpenRPC from its method `pages`.
 */
export const loadProtocolSpec = async ({
  url,
  fetchText,
  format,
  endpoints,
  tools,
  pages,
}: LoadProtocolSpecOptions): Promise<ProtocolSpec> => {
  if (format === 'openrpc') {
    return { format, document: readOpenRpc(await fetchText(url)), endpoints };
  }
  if (format === 'zabbix-html' || format === 'bitdefender-html') {
    if (pages === undefined) {
      throw new Error('A JSON-RPC reference needs the pages of the methods to convert');
    }
    const document = await loadJsonRpcReference({ format, url, pages, endpoints, fetchText });
    return { format: 'openrpc', document, endpoints };
  }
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
): ProtocolSpec => {
  const snapshotFormat = protocolSnapshotFormat(format);
  return snapshotFormat === 'mcp'
    ? { format: snapshotFormat, tools: readTools(snapshot), endpoints }
    : snapshotFormat === 'openrpc'
      ? { format: snapshotFormat, document: readOpenRpc(snapshot), endpoints }
      : { format: snapshotFormat, sdl: snapshot, endpoints };
};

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

const COMPONENT_SCHEMA_REF = /^#\/components\/schemas\/(.+)$/;

const refsIn = (node: unknown): string[] =>
  Array.isArray(node)
    ? node.flatMap(refsIn)
    : isRecord(node)
      ? [
          ...(typeof node.$ref === 'string' ? [node.$ref] : []),
          ...Object.values(node).flatMap(refsIn),
        ]
      : [];

const componentOf = (document: OpenRpcDocument, ref: string): unknown => {
  const name = COMPONENT_SCHEMA_REF.exec(ref)?.[1];
  return name === undefined ? undefined : document.components?.schemas?.[name];
};

// The component schemas that reach themselves through refs, which can't be inlined.
const recursiveRefsOf = (document: OpenRpcDocument): Set<string> => {
  const refs = Object.keys(document.components?.schemas ?? {}).map(
    (name) => `#/components/schemas/${name}`
  );
  const reaches = (from: string, target: string, seen: Set<string>): boolean =>
    refsIn(componentOf(document, from)).some(
      (ref) => ref === target || (!seen.has(ref) && reaches(ref, target, seen.add(ref)))
    );
  return new Set(refs.filter((ref) => reaches(ref, ref, new Set())));
};

// Replaces each ref to a component schema with the schema, so a projected method's schemas stand
// alone. Refs to recursive schemas stay, and are added to `kept`.
const inlineRefs = (
  document: OpenRpcDocument,
  node: unknown,
  recursive: ReadonlySet<string>,
  kept: Set<string>
): unknown => {
  if (Array.isArray(node)) {
    return node.map((item) => inlineRefs(document, item, recursive, kept));
  }
  if (!isRecord(node)) {
    return node;
  }
  const { $ref: ref } = node;
  if (typeof ref === 'string') {
    const target = componentOf(document, ref);
    if (recursive.has(ref) || target === undefined) {
      if (target === undefined) {
        throw new Error(`The OpenRPC document has no schema at ${ref}`);
      }
      kept.add(ref);
      return node;
    }
    return inlineRefs(document, target, recursive, kept);
  }
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [key, inlineRefs(document, value, recursive, kept)])
  );
};

const projectOpenRpc = (document: OpenRpcDocument, names: readonly string[]): string => {
  const used = new Set(names);
  const recursive = recursiveRefsOf(document);
  const kept = new Set<string>();
  const contract = (schema: unknown) =>
    contractOfSchema(inlineRefs(document, schema, recursive, kept)) as Record<string, unknown>;
  const methods = document.methods
    .filter(({ name }) => used.has(name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(({ name, params, paramStructure, result, ...method }): OpenRpcMethod => ({
      name,
      params: params.map(({ name: param, schema, required }) => ({
        name: param,
        schema: contract(schema),
        ...(required ? { required } : {}),
      })),
      ...(paramStructure === undefined ? {} : { paramStructure }),
      ...(result === undefined
        ? {}
        : { result: { name: result.name, schema: contract(result.schema) } }),
      ...(method['x-params-value'] ? { 'x-params-value': true as const } : {}),
      ...(method['x-params-list'] ? { 'x-params-list': true as const } : {}),
      ...(method['x-read-only'] ? { 'x-read-only': true as const } : {}),
    }));
  // The recursive schemas kept refs reach, and those their own refs reach.
  const schemas: Record<string, unknown> = {};
  for (const ref of kept) {
    const name = COMPONENT_SCHEMA_REF.exec(ref)?.[1];
    if (name !== undefined && !(name in schemas)) {
      schemas[name] = contract(componentOf(document, ref));
    }
  }
  return toStableJson({
    openrpc: document.openrpc,
    info: { title: document.info.title, version: document.info.version },
    methods,
    ...(Object.keys(schemas).length > 0 ? { components: { schemas } } : {}),
  });
};

/**
 * What a source's snapshot holds: the operations the connector calls, by name as the emulator names
 * them, and what they reference, without documentation. `namedTypes` are the types GraphQL
 * requests name, which they need to validate against the snapshot. JSON-RPC methods are kept with
 * their schemas' refs inlined.
 */
export const projectProtocolSpec = (
  spec: ProtocolSpec,
  names: readonly string[],
  namedTypes: readonly string[] = []
): string =>
  spec.format === 'mcp'
    ? projectTools(spec.tools, names)
    : spec.format === 'openrpc'
      ? projectOpenRpc(spec.document, names)
      : projectSdl(spec.sdl, names, namedTypes);

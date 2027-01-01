/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { JsonSchema, OpenApiDocument } from '../../../emulator/schema/types';
import { isRecord } from '../../../emulator/schema/schema_walk';

// Check Point's Management API reference (https://sc1.checkpoint.com/documents/latest/APIs/) is a
// JavaScript app that reads JSON its documentation generator writes, a folder per API version
// (`data/v2.2.1/dynamic/`): `apis.json` describes every command with the objects it takes and
// returns, and `examples.json` holds example requests and replies. Every command is
// `POST https://<server>/web_api/<command>`, and every one but `login` takes the session id that
// `login` returns in the `X-chkp-sid` header. Each customer runs its own management server.
const SERVERS = [
  { url: 'https://{host}', variables: { host: { default: 'management.example.com' } } },
];
const SESSION_HEADER = 'X-chkp-sid';
const SESSION_SCHEME = 'CheckPointSession';
const API_PREFIX = '/web_api';

interface DocgenType {
  readonly name: string;
  readonly 'object-name'?: string;
  readonly 'element-type'?: DocgenType;
  readonly 'valid-values'?: readonly string[];
}

const typeSchema: z.ZodType<DocgenType> = z.lazy(() =>
  z.object({
    name: z.string(),
    'object-name': z.string().optional(),
    'element-type': typeSchema.optional(),
    'valid-values': z.array(z.string()).optional(),
  })
);

const alternativeSchema = lazySchema(() =>
  z.object({
    name: z.string().min(1),
    description: z.string().optional(),
    types: z.array(typeSchema),
    aliases: z.array(z.string().min(1)).optional(),
    deprecated: z.boolean().optional(),
    'default-value': z.string().optional(),
    'field-in-request': z.boolean().optional(),
  })
);

const fieldSchema = lazySchema(() =>
  alternativeSchema.extend({
    required: z.boolean().optional(),
    'field-alternatives': z.array(alternativeSchema).optional(),
  })
);

type DocgenAlternative = z.infer<typeof alternativeSchema>;

const objectSchema = lazySchema(() =>
  z.object({
    name: z.string().min(1),
    description: z.string().optional(),
    fields: z.array(fieldSchema),
    'under-more-fields': z.array(fieldSchema).optional(),
    'required-fields': z.array(fieldSchema).optional(),
  })
);

type DocgenObject = z.infer<typeof objectSchema>;

const replySchema = lazySchema(() => z.object({ 'status-code': z.string(), object: typeSchema }));

const commandSchema = lazySchema(() =>
  z.object({
    name: z.object({ web: z.string().regex(/^[a-z0-9-]+$/) }),
    description: z.string().optional(),
    deprecated: z.boolean().optional(),
    headers: z.array(z.object({ name: z.string() })),
    request: z.string().min(1),
    response: z.object({
      'on-success': z.object({ web: replySchema }),
      'on-failure': z.object({ web: replySchema }).optional(),
    }),
  })
);

type DocgenCommand = z.infer<typeof commandSchema>;

const apisSchema = lazySchema(() =>
  z.object({
    version: z.string().min(1),
    commands: z.array(commandSchema).min(1),
    objects: z.array(objectSchema),
  })
);

const examplesSchema = lazySchema(() =>
  z.object({
    examples: z.record(
      // `<command>/<title>`
      z.string().regex(/^[a-z0-9-]+\/./),
      z.object({
        web: z
          .object({
            request: z.object({ body: z.string().optional() }).optional(),
            response: z.object({ body: z.string().optional() }).optional(),
          })
          .optional(),
      })
    ),
  })
);

export interface CheckPointDocgenInput {
  /** `apis.json`, parsed. */
  readonly apis: unknown;
  /** `examples.json`, parsed. */
  readonly examples: unknown;
}

// Component names may only hold these characters; Java names of nested classes have a `$`.
const componentNameOf = (objectName: string): string => objectName.replace(/[^A-Za-z0-9._-]/g, '_');

const refTo = (objectName: string): JsonSchema => ({
  $ref: `#/components/schemas/${componentNameOf(objectName)}`,
});

const toTypeSchema = (type: DocgenType, objects: ReadonlyMap<string, DocgenObject>): JsonSchema => {
  switch (type.name) {
    case 'string':
      return {
        type: 'string',
        ...(type['valid-values']?.length ? { enum: [...type['valid-values']] } : {}),
      };
    case 'integer':
    case 'boolean':
      return { type: type.name };
    case 'list':
      return {
        type: 'array',
        items: type['element-type'] ? toTypeSchema(type['element-type'], objects) : {},
      };
    case 'object': {
      const objectName = type['object-name'];
      return objectName !== undefined && objects.has(objectName)
        ? refTo(objectName)
        : { type: 'object' };
    }
    default:
      // A type the generator doesn't describe further, such as a date: anything.
      return {};
  }
};

/**
 * The default of a field, where the reference gives a value: `true` or `false`, a number, or one
 * of the values a string takes. Other defaults are prose, such as "Depends on the policy package".
 */
const defaultOf = ({ types, 'default-value': value }: DocgenAlternative): unknown => {
  const [first] = types;
  if (value === undefined || value === '' || first === undefined) {
    return undefined;
  }
  if (first.name === 'boolean' && /^(true|false)$/i.test(value)) {
    return value.toLowerCase() === 'true';
  }
  if (first.name === 'integer' && /^-?\d+$/.test(value)) {
    return Number(value);
  }
  if (first.name === 'string' && first['valid-values']?.includes(value)) {
    return value;
  }
  return undefined;
};

const toFieldSchema = (
  field: DocgenAlternative,
  objects: ReadonlyMap<string, DocgenObject>
): JsonSchema => {
  const variants = field.types.map((type) => toTypeSchema(type, objects));
  const unique = [
    ...new Map(variants.map((variant) => [JSON.stringify(variant), variant])).values(),
  ];
  // A field of several types takes any of them: a name or a list of names, an object or its uid.
  const schema: JsonSchema = unique.length === 1 ? { ...unique[0] } : { anyOf: unique };
  const defaultValue = defaultOf(field);
  return {
    ...schema,
    ...(field.description ? { description: field.description } : {}),
    ...(defaultValue !== undefined ? { default: defaultValue } : {}),
    ...(field.deprecated ? { deprecated: true } : {}),
  };
};

const namesOf = ({ name, aliases = [] }: DocgenAlternative): string[] => [name, ...aliases];

/**
 * Converts an object. Fields of requests come with `field-in-request`, and a request with a field
 * the object doesn't list fails (`generic_err_invalid_parameter_name`), so request objects take
 * no other properties. A required field is met by any of its names: its own, its aliases and its
 * alternatives (`ip-address`, `ipv4-address` or `ipv6-address`). That is `anyOf`, not `oneOf`, as
 * some alternatives go together, such as `ipv4-address` with `ipv6-address`.
 */
const toObjectSchema = (
  object: DocgenObject,
  objects: ReadonlyMap<string, DocgenObject>
): JsonSchema => {
  const fields = [
    ...(object['required-fields'] ?? []),
    ...object.fields,
    ...(object['under-more-fields'] ?? []),
  ];
  if (fields.length === 0) {
    // Java's `Object` and `Map`, and `void`: any object.
    return { type: 'object' };
  }
  const properties: Record<string, JsonSchema> = {};
  const addProperty = (field: DocgenAlternative) => {
    const schema = toFieldSchema(field, objects);
    for (const name of namesOf(field)) {
      properties[name] ??= schema;
    }
  };
  const required: string[] = [];
  const choices: JsonSchema[] = [];
  for (const field of fields) {
    addProperty(field);
    const alternatives = field['field-alternatives'] ?? [];
    alternatives.forEach(addProperty);
    if (field.required !== true) {
      continue;
    }
    const names = [...namesOf(field), ...alternatives.flatMap(namesOf)];
    if (names.length === 1) {
      required.push(field.name);
    } else {
      choices.push({ anyOf: names.map((name) => ({ required: [name] })) });
    }
  }
  const isRequest = fields.some((field) => field['field-in-request'] === true);
  return {
    type: 'object',
    ...(object.description ? { description: object.description } : {}),
    properties,
    ...(required.length > 0 ? { required: [...new Set(required)] } : {}),
    ...(choices.length === 1 ? choices[0] : {}),
    ...(choices.length > 1 ? { allOf: choices } : {}),
    ...(isRequest ? { additionalProperties: false } : {}),
  };
};

const parseBody = (body: string | undefined): unknown => {
  if (body === undefined) {
    return undefined;
  }
  try {
    const value: unknown = JSON.parse(body);
    return isRecord(value) ? value : undefined;
  } catch {
    // The examples are written by hand, and some aren't JSON.
    return undefined;
  }
};

interface CommandExamples {
  readonly requests: Record<string, { readonly value: unknown }>;
  readonly responses: Record<string, { readonly value: unknown }>;
}

/** The web examples of each command, by their titles, which are keyed `<command>/<title>`. */
const examplesByCommand = (
  examples: z.infer<typeof examplesSchema>['examples']
): Map<string, CommandExamples> => {
  const byCommand = new Map<string, CommandExamples>();
  for (const [key, { web }] of Object.entries(examples)) {
    const separator = key.indexOf('/');
    const command = key.slice(0, separator);
    const title = key.slice(separator + 1);
    const entry = byCommand.get(command) ?? { requests: {}, responses: {} };
    const request = parseBody(web?.request?.body);
    const response = parseBody(web?.response?.body);
    if (request !== undefined) {
      entry.requests[title] = { value: request };
    }
    if (response !== undefined) {
      entry.responses[title] = { value: response };
    }
    byCommand.set(command, entry);
  }
  return byCommand;
};

const jsonContent = (
  schema: JsonSchema,
  examples: Record<string, { readonly value: unknown }> | undefined
) => ({
  'application/json': {
    schema,
    ...(examples && Object.keys(examples).length > 0 ? { examples } : {}),
  },
});

const replyStatusesOf = (statusCodes: string): string[] =>
  statusCodes
    .split(',')
    .map((status) => status.trim())
    .filter((status) => /^[1-5]\d\d$/.test(status));

const toOperation = (
  command: DocgenCommand,
  objects: ReadonlyMap<string, DocgenObject>,
  examples: CommandExamples | undefined
) => {
  const { web: name } = command.name;
  const success = command.response['on-success'].web;
  const failure = command.response['on-failure']?.web;
  const takesSession = command.headers.some(
    (header) => header.name.toLowerCase() === SESSION_HEADER.toLowerCase()
  );
  const responses: Record<string, unknown> = {};
  for (const status of replyStatusesOf(success['status-code'])) {
    responses[status] = {
      description: 'Success',
      content: jsonContent(toTypeSchema(success.object, objects), examples?.responses),
    };
  }
  if (failure !== undefined) {
    for (const status of replyStatusesOf(failure['status-code'])) {
      responses[status] ??= {
        description: 'Failure',
        content: jsonContent(toTypeSchema(failure.object, objects), undefined),
      };
    }
  }
  return {
    operationId: name,
    ...(command.description ? { summary: command.description } : {}),
    ...(command.deprecated ? { deprecated: true } : {}),
    // `login` is the one command without a session.
    security: takesSession ? [{ [SESSION_SCHEME]: [] }] : [],
    requestBody: {
      required: true,
      content: jsonContent(
        objects.has(command.request) ? refTo(command.request) : { type: 'object' },
        examples?.requests
      ),
    },
    responses,
  };
};

/**
 * Converts Check Point's documentation-generator JSON (`apis.json` and `examples.json`) to
 * OpenAPI 3.1: a `POST /web_api/<command>` per command, with its request and reply objects as
 * component schemas, and `info.version` the API version the reference describes, such as `v2.2.1`.
 */
export const convertCheckPointDocgen = ({
  apis,
  examples,
}: CheckPointDocgenInput): OpenApiDocument => {
  const parsedApis = apisSchema.safeParse(apis);
  if (!parsedApis.success) {
    throw new Error(
      `Not a Check Point API reference (apis.json): ${z.prettifyError(parsedApis.error)}`
    );
  }
  const parsedExamples = examplesSchema.safeParse(examples);
  if (!parsedExamples.success) {
    throw new Error(
      `Not a Check Point API reference's examples.json: ${z.prettifyError(parsedExamples.error)}`
    );
  }
  const { version, commands, objects: objectList } = parsedApis.data;
  const objects = new Map(objectList.map((object) => [object.name, object]));
  const exampleMap = examplesByCommand(parsedExamples.data.examples);
  const paths = Object.fromEntries(
    commands.map((command) => [
      `${API_PREFIX}/${command.name.web}`,
      { post: toOperation(command, objects, exampleMap.get(command.name.web)) },
    ])
  );
  return {
    openapi: '3.1.0',
    info: { title: 'Check Point Management API', version },
    servers: SERVERS,
    paths,
    components: {
      schemas: Object.fromEntries(
        objectList.map((object) => [componentNameOf(object.name), toObjectSchema(object, objects)])
      ),
      securitySchemes: {
        [SESSION_SCHEME]: { type: 'apiKey', in: 'header', name: SESSION_HEADER },
      },
    },
  };
};

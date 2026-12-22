/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { JsonSchema, OpenApiDocument } from '../../../emulator/schema/types';
import { AWS_JSON_EXTENSION } from '../../../emulator/contract/extensions';
import { isRecord } from '../../../emulator/schema/schema_walk';
import { createShapeConverter, isRequired } from './shape_schema';
import type { SmithyModel } from './smithy_model';
import {
  collectOperations,
  documentationOf,
  endpointPrefixOf,
  errorStatus,
  getShape,
  hasTrait,
  membersOf,
  pickService,
  protocolsOf,
  regionalServers,
  shapeName,
  sigv4Security,
  sigv4SecuritySchemes,
} from './smithy_model';

// https://smithy.io/2.0/aws/protocols/aws-json-1_0-protocol.html and its 1.1 counterpart.
const AWS_JSON_VERSIONS: Readonly<Record<string, string>> = {
  'aws.protocols#awsJson1_0': '1.0',
  'aws.protocols#awsJson1_1': '1.1',
};

/** Whether a model's service (the only one, or the given one) uses awsJson1_0 or awsJson1_1. */
export const isAwsJsonModel = (model: SmithyModel, service?: string): boolean =>
  protocolsOf(pickService(model, service)[1]).some((protocol) => protocol in AWS_JSON_VERSIONS);

/**
 * Describes a Smithy model of an AWS JSON RPC service (`awsJson1_0` or `awsJson1_1`) as an
 * OpenAPI document: an operation per Smithy operation at `POST /<Operation>` on the regional
 * host, with the input and output documents by member name and the modeled errors. The
 * `x-amz-json` extension names what the emulator needs to serve it.
 */
export const toAwsJsonDocument = (
  model: SmithyModel,
  { service: id }: { readonly service?: string } = {}
): OpenApiDocument => {
  const [serviceId, service] = pickService(model, id);
  const protocol = protocolsOf(service).find((trait) => trait in AWS_JSON_VERSIONS);
  if (!protocol) {
    throw new Error(
      `${serviceId} uses neither aws.protocols#awsJson1_0 nor aws.protocols#awsJson1_1`
    );
  }
  const version = AWS_JSON_VERSIONS[protocol];
  const contentType = `application/x-amz-json-${version}`;
  const endpointPrefix = endpointPrefixOf(serviceId, service);
  const targetPrefix = shapeName(serviceId);
  // awsJson documents name members as modeled, ignoring `@jsonName`.
  const converter = createShapeConverter(model, { jsonNames: false, nonNumericFloats: true });
  const { components } = converter;
  // A structure's members as a JSON document, registered as a component; error documents also
  // carry their `__type`.
  const toContentSchema = (
    shapeId: string | undefined,
    componentName: string,
    extra: Readonly<Record<string, JsonSchema>> = {}
  ): JsonSchema => {
    const { properties, ...schema } = converter.toObjectSchema(membersOf(model, shapeId));
    components[componentName] = {
      ...schema,
      properties: { ...(isRecord(properties) ? properties : {}), ...extra },
    };
    return { $ref: `#/components/schemas/${componentName}` };
  };

  // Bodies are AWS's media type, or `application/json` as CloudWatch's legacy form sends them;
  // samples take the first, which `toResponse` gives AWS's media type.
  const bothMediaTypes = (schema: JsonSchema) => ({
    'application/json': { schema },
    [contentType]: { schema },
  });

  const paths: Record<string, unknown> = {};
  for (const operationId of collectOperations(model, serviceId)) {
    const operation = model.shapes[operationId];
    if (!operation) {
      continue;
    }
    const name = shapeName(operationId);
    const input = toContentSchema(operation.input?.target, `${name}RequestContent`);
    const errors = new Map<string, JsonSchema[]>();
    for (const { target } of [...(operation.errors ?? []), ...(service.errors ?? [])]) {
      const code = errorStatus(getShape(model, target));
      const schema = toContentSchema(target, `${shapeName(target)}ResponseContent`, {
        __type: { type: 'string' },
      });
      errors.set(code, [...(errors.get(code) ?? []), schema]);
    }
    paths[`/${name}`] = {
      post: {
        operationId: name,
        ...documentationOf(operation),
        ...(hasTrait(operation.traits, 'smithy.api#deprecated') ? { deprecated: true } : {}),
        // Operations whose input has no required members take an empty body as well as `{}`.
        requestBody: {
          required: membersOf(model, operation.input?.target).some(([, member]) =>
            isRequired(member)
          ),
          content: bothMediaTypes(input),
        },
        responses: {
          '200': {
            description: `${name} 200 response`,
            content: bothMediaTypes(
              toContentSchema(operation.output?.target, `${name}ResponseContent`)
            ),
          },
          ...Object.fromEntries(
            [...errors].map(([code, schemas]) => [
              code,
              {
                description: `${code} response`,
                // Errors with only a `message` match several of their status' errors.
                content: bothMediaTypes(schemas.length === 1 ? schemas[0] : { anyOf: schemas }),
              },
            ])
          ),
        },
      },
    };
  }

  return {
    openapi: '3.0.3',
    info: {
      title: String(service.traits?.['smithy.api#title'] ?? targetPrefix),
      version: service.version ?? '1',
    },
    servers: regionalServers(endpointPrefix),
    paths,
    components: { schemas: components, ...sigv4SecuritySchemes(service) },
    ...sigv4Security(service),
    [AWS_JSON_EXTENSION]: { version, targetPrefix, endpointPrefix },
  };
};

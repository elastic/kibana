/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import type { OpenApiDocument } from '../../../schema/types';

// The protocol compliance tests AWS publishes with Smithy. The fixtures and how to regenerate them
// are described in aws_protocol_tests/README.md.
const FIXTURES = join(__dirname, 'aws_protocol_tests');

/** An `@httpRequestTests` case. */
export interface RequestTest {
  readonly id: string;
  readonly protocol: string;
  readonly method: string;
  readonly uri: string;
  /** For operations with an `@endpoint` host prefix: the client's host and the one it calls. */
  readonly host?: string;
  readonly resolvedHost?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly queryParams?: readonly string[];
  readonly body?: string;
  readonly bodyMediaType?: string;
  readonly appliesTo?: 'client' | 'server';
}

/** An `@httpResponseTests` case. */
export interface ResponseTest {
  readonly id: string;
  readonly protocol: string;
  readonly code: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly appliesTo?: 'client' | 'server';
}

export interface TestModel {
  readonly shapes: Readonly<
    Record<
      string,
      {
        readonly type?: string;
        readonly traits?: Readonly<Record<string, unknown>>;
        readonly errors?: ReadonlyArray<{ readonly target: string }>;
      }
    >
  >;
}

const readJson = (file: string) => JSON.parse(readFileSync(join(FIXTURES, file), 'utf8'));

// The test cases are traits of the Smithy model; the emulator serves its committed conversion.
export const loadModel = (file: string): TestModel => readJson(file);

export const loadDocument = (file: string): OpenApiDocument =>
  readJson(file.replace(/\.smithy\.json$/, '.openapi.json'));

/** The cases of a protocol that apply to servers, each with its id and the shape it is a trait of. */
export const testsOf = <T extends RequestTest | ResponseTest>(
  model: TestModel,
  trait: string,
  protocol: string
): Array<[string, string, T]> =>
  Object.entries(model.shapes).flatMap(([shapeId, shape]) => {
    const cases = shape.traits?.[trait];
    return (Array.isArray(cases) ? (cases as T[]) : [])
      .filter(
        (test) => test.protocol === `aws.protocols#${protocol}` && test.appliesTo !== 'client'
      )
      .map((test): [string, string, T] => [test.id, shapeId, test]);
  });

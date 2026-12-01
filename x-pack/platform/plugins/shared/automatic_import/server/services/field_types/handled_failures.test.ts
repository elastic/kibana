/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describeHandledFailure, getHandledFailureText } from './handled_failures';

describe('getHandledFailureText', () => {
  it('reports documents the standard on_failure handler marked or described', () => {
    expect(
      getHandledFailureText({ event: { kind: 'pipeline_error' }, error: { message: ['x'] } })
    ).toBe('{"message":["x"]}');
    expect(
      getHandledFailureText({ error: { message: ["Processor 'convert' with tag 't' failed"] } })
    ).toContain("Processor 'convert'");
  });

  it('ignores an ordinary error field from the parsed log', () => {
    expect(getHandledFailureText({ error: { message: 'NullPointerException' } })).toBeUndefined();
    expect(getHandledFailureText({ message: 'ok' })).toBeUndefined();
  });
});

describe('describeHandledFailure', () => {
  it('shortens the standard on_failure message to the processor and its error', () => {
    expect(
      describeHandledFailure({
        event: { kind: 'pipeline_error' },
        error: {
          message: [
            "Processor 'remove' in pipeline '_simulate_pipeline' failed with message 'field [a] not present as part of path [a]'",
          ],
        },
      })
    ).toBe('remove processor: field [a] not present as part of path [a]');
    expect(
      describeHandledFailure({
        error: {
          message:
            "Processor 'convert' with tag 'automatic_import_field_type:x' in pipeline 'p' failed with message 'unable to convert [abc] to long'",
        },
      })
    ).toBe('convert processor: unable to convert [abc] to long');
  });

  it('keeps other messages as they are', () => {
    expect(
      describeHandledFailure({
        event: { kind: 'pipeline_error' },
        error: { message: 'Custom failure' },
      })
    ).toBe('Custom failure');
  });

  it('returns undefined when the document did not fail', () => {
    expect(describeHandledFailure({ error: { message: 'NullPointerException' } })).toBeUndefined();
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CONFIDENCE_CONTRACT_RULE } from '@kbn/significant-events-schema';
import { DETECTION_TRIAGER_MAX_TOOL_CALLS_PER_CASE } from '..';
import instructions from './detection_triager.md.text';

const normalize = (text: string): string =>
  text.replace(/blast_radius/g, 'blast radius').replace(/\s+/g, ' ');

// The instructions copy what code owns: a change to either side has to reach the other.
describe('detection triager instructions', () => {
  it('carry the confidence contract of the schema package', () => {
    expect(normalize(instructions)).toContain(normalize(CONFIDENCE_CONTRACT_RULE));
  });

  it('state the tool call budget the code enforces', () => {
    expect(instructions).toContain(`${DETECTION_TRIAGER_MAX_TOOL_CALLS_PER_CASE} tool calls`);
  });
});

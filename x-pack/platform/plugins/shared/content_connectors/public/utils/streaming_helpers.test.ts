/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Connector } from '@kbn/search-connectors';

import {
  hasDeadLetterConfiguration,
  hasStreamingConfiguration,
  isStreamingEnabled,
} from './streaming_helpers';

const connector = (configuration: unknown) =>
  ({ configuration }) as Pick<Connector, 'configuration'>;
const field = (value: unknown) => ({ label: 'Field', type: 'bool', value });

describe('streaming helpers', () => {
  it('handles a connector without configuration', () => {
    expect(hasStreamingConfiguration(connector(undefined))).toBe(false);
    expect(hasStreamingConfiguration(connector({}))).toBe(false);
    expect(hasDeadLetterConfiguration(connector(null))).toBe(false);
    expect(isStreamingEnabled(connector(undefined))).toBe(false);
  });

  it('detects the streaming and dead letter fields', () => {
    expect(hasStreamingConfiguration(connector({ streaming_enabled: field(false) }))).toBe(true);
    expect(hasStreamingConfiguration(connector({ dead_letter_enabled: field(false) }))).toBe(true);
    expect(hasDeadLetterConfiguration(connector({ streaming_enabled: field(true) }))).toBe(false);
    expect(hasDeadLetterConfiguration(connector({ dead_letter_enabled: field(false) }))).toBe(true);
  });

  it('reads the streaming toggle', () => {
    expect(isStreamingEnabled(connector({ streaming_enabled: field(true) }))).toBe(true);
    expect(isStreamingEnabled(connector({ streaming_enabled: field(false) }))).toBe(false);
    expect(isStreamingEnabled(connector({ streaming_enabled: field('true') }))).toBe(false);
  });
});

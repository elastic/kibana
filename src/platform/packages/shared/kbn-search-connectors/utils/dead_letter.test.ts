/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Connector } from '../types';
import {
  getDeadLetterSettings,
  getDeadLetterTemplateName,
  isOutsideElasticManagedPrefix,
} from './dead_letter';

const connector = (values: Record<string, unknown>, indexName: string | null = 'content-orders') =>
  ({
    configuration: Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, { value }])
    ),
    index_name: indexName,
  }) as unknown as Connector;

describe('dead letter helpers', () => {
  it('returns nothing when the dead letter stream is off or not configurable', () => {
    expect(getDeadLetterSettings(connector({}))).toBeUndefined();
    expect(getDeadLetterSettings(connector({ dead_letter_enabled: false }))).toBeUndefined();
    expect(
      getDeadLetterSettings({ configuration: null, index_name: 'a' } as unknown as Connector)
    ).toBeUndefined();
  });

  it('defaults the name to the index name followed by -dlq and the retention to 7d', () => {
    expect(getDeadLetterSettings(connector({ dead_letter_enabled: true }))).toEqual({
      dataStream: 'content-orders-dlq',
      retention: '7d',
    });
    expect(
      getDeadLetterSettings(
        connector({
          dead_letter_data_stream: '  ',
          dead_letter_enabled: true,
          dead_letter_retention: '',
        })
      )
    ).toEqual({ dataStream: 'content-orders-dlq', retention: '7d' });
  });

  it('uses the configured name and retention', () => {
    expect(
      getDeadLetterSettings(
        connector({
          dead_letter_data_stream: 'content-rejected',
          dead_letter_enabled: true,
          dead_letter_retention: ' 12h ',
        })
      )
    ).toEqual({ dataStream: 'content-rejected', retention: '12h' });
  });

  it('returns nothing without a name and without an index', () => {
    expect(getDeadLetterSettings(connector({ dead_letter_enabled: true }, null))).toBeUndefined();
  });

  it('names the template after the data stream', () => {
    expect(getDeadLetterTemplateName('content-orders-dlq')).toEqual(
      'connectors-dlq-content-orders-dlq'
    );
  });

  it('flags names an Elastic managed connector cannot write', () => {
    expect(isOutsideElasticManagedPrefix('content-orders-dlq')).toBe(false);
    expect(isOutsideElasticManagedPrefix('orders-dlq')).toBe(true);
  });
});

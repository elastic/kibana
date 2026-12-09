/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { bindAnnotations } from './lens_annotations';

const lensWith = (annotations: unknown[]) => ({
  state: { visualization: { layers: [{ layerType: 'annotations', annotations }] } },
});

const timeChart = { type: 'xyChart', x: { type: 'time' } };

describe('bindAnnotations', () => {
  it('reads each query event’s extra fields and text field, as Lens’s tooltip and marker show them', async () => {
    const queries: string[] = [];
    const { annotations, refusals } = await bindAnnotations(
      lensWith([
        {
          id: 'big',
          type: 'query',
          label: 'Event',
          timeField: 'order_date',
          textVisibility: true,
          textField: 'customer_full_name',
          extraFields: ['taxful_total_price', 'category'],
          filter: { query: 'taxful_total_price:>250', language: 'lucene' },
        },
      ]),
      timeChart,
      {
        window: { from: '2026-11-26T00:00:00.000Z', to: '2026-12-03T00:00:00.000Z' },
        esql: 'FROM kibana_sample_data_ecommerce | STATS c = COUNT(*)',
        executeEsql: async (query) => {
          queries.push(query);
          return {
            columns: [
              { name: 'order_date', type: 'date' },
              { name: 'taxful_total_price', type: 'double' },
              { name: 'category', type: 'keyword' },
              { name: 'customer_full_name', type: 'keyword' },
            ],
            values: [
              ['2026-11-27T17:16:48.000Z', 310.984375, ["Men's Clothing", 'Women'], 'Eddie'],
            ],
          };
        },
      }
    );

    expect(refusals).toEqual([]);
    expect(queries[0]).toContain(
      'KEEP `order_date`, `taxful_total_price`, `category`, `customer_full_name`'
    );
    expect(queries[0]).toContain('QSTR("taxful_total_price:>250")');
    expect(annotations).toEqual([
      {
        key: 'big:0',
        label: "Event (taxful_total_price: 310.984, category: Men's Clothing, Women)",
        text: 'Eddie',
        at: '2026-11-27T17:16:48.000Z',
      },
    ]);
  });

  it('gives a manual event its label as text only when Lens shows it', async () => {
    const at = '2026-11-27T00:00:00.000Z';
    const { annotations } = await bindAnnotations(
      lensWith([
        {
          id: 'shown',
          label: 'Sale',
          textVisibility: true,
          key: { type: 'point_in_time', timestamp: at },
        },
        { id: 'hidden', label: 'Quiet', key: { type: 'point_in_time', timestamp: at } },
      ]),
      timeChart,
      { window: undefined, esql: '', executeEsql: async () => ({ columns: [], values: [] }) }
    );

    expect(annotations).toEqual([
      { key: 'shown', label: 'Sale', text: 'Sale', at },
      { key: 'hidden', label: 'Quiet', at },
    ]);
  });
});

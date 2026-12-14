/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseIdentityProposal, renderExtractionInput } from './extract';

describe('parseIdentityProposal', () => {
  it('normalizes non-empty identifiers into identifying_metadata and trims values', () => {
    expect(
      parseIdentityProposal({
        source: 'elastic',
        connector_id: ' remote-es ',
        alert_id: '',
        rule_id: ' rule-1 ',
        instance_key: '   ',
        extra_identifiers: [
          { key: 'monitor_id', value: ' mon-42 ' },
          { key: 'rule_id', value: 'ignored-override' },
          { key: 'blank', value: '   ' },
        ],
      })
    ).toEqual({
      source: 'elastic',
      connector_id: 'remote-es',
      identifying_metadata: {
        rule_id: 'rule-1',
        monitor_id: 'mon-42',
      },
    });
  });

  it('drops model placeholder tokens on IDs while preserving literal instance keys', () => {
    expect(
      parseIdentityProposal({
        source: 'elastic',
        connector_id: '<UNKNOWN>',
        alert_id: 'N/A',
        rule_id: 'rule-1',
        instance_key: 'unknown',
      })
    ).toEqual({
      source: 'elastic',
      connector_id: null,
      identifying_metadata: {
        rule_id: 'rule-1',
        instance_key: 'unknown',
      },
    });
  });

  it('rejects a source outside the list', () => {
    expect(() => parseIdentityProposal({ source: 'splunk' })).toThrow(/Invalid identity proposal/);
  });

  it('bounds extra identifiers and their value length without persisting raw evidence', () => {
    const parsed = parseIdentityProposal({
      source: 'datadog',
      connector_id: '',
      alert_id: '',
      rule_id: '',
      instance_key: '',
      extra_identifiers: Array.from({ length: 20 }, (_, i) => ({
        key: `k${i}`,
        value: 'x'.repeat(2000),
      })),
    });
    expect(Object.keys(parsed.identifying_metadata)).toHaveLength(8);
    expect(String(parsed.identifying_metadata.k0).length).toBeLessThanOrEqual(500);
    expect(parsed).not.toHaveProperty('evidence');
  });
});

describe('renderExtractionInput', () => {
  it('lays out the post, the connectors (host only) and the tool calls', () => {
    const rendered = renderExtractionInput({
      postText: 'Alert High error rate is active',
      postPermalink: 'https://slack/p1',
      postReceivedAt: '2026-11-24T10:00:00.000Z',
      connectors: [
        { id: 'remote-es', name: 'Prod', type: '.elasticsearch', host: 'prod.es.example.com:9243' },
      ],
      toolCalls: [],
    });
    expect(rendered).toContain('Message received at 2026-11-24T10:00:00.000Z (https://slack/p1):');
    expect(rendered).toContain('<message>\nAlert High error rate is active\n</message>');
    expect(rendered).toContain(
      '- id=remote-es type=.elasticsearch name="Prod" host=prod.es.example.com:9243'
    );
  });

  it('says when there are no connectors', () => {
    expect(
      renderExtractionInput({
        postText: 'hi',
        postReceivedAt: '2026-11-24T10:00:00.000Z',
        connectors: [],
        toolCalls: [],
      })
    ).toContain('Connectors:\n(none)');
  });
});

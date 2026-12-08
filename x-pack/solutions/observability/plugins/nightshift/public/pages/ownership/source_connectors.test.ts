/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mapSourceToConnector, sourceOptions, type ConnectorLike } from './source_connectors';

const connectors: ConnectorLike[] = [
  { id: 'c-pd', name: 'PagerDuty', connector_type_id: '.pagerduty_mcp' },
  { id: 'c-gh', name: 'GitHub (platform)', connector_type_id: '.github' },
  { id: 'c-rootly', name: 'Rootly', connector_type_id: '.http' },
  { id: 'c-es', name: 'Elasticsearch', connector_type_id: '.elasticsearch' },
];

const idOf = (source: string) => mapSourceToConnector(source, connectors)?.id;

describe('mapSourceToConnector', () => {
  it('matches the connector by name, id, type or brand, ignoring case and separators', () => {
    expect(idOf('PagerDuty')).toBe('c-pd');
    expect(idOf('pagerduty')).toBe('c-pd');
    expect(idOf('pager-duty')).toBe('c-pd');
    expect(idOf('github')).toBe('c-gh');
    expect(idOf('C-ROOTLY')).toBe('c-rootly');
    expect(idOf('Rootly')).toBe('c-rootly');
    expect(idOf('elasticsearch')).toBe('c-es');
  });

  it('maps import names to their connector', () => {
    expect(idOf('pagerduty-import')).toBe('c-pd');
    expect(idOf('rootly-import')).toBe('c-rootly');
  });

  it('maps free text, a person or an unconfigured system to none', () => {
    expect(
      idOf('investigation: PagerDuty services kibana-sdh and service-sdh-kibana')
    ).toBeUndefined();
    expect(idOf('person')).toBeUndefined();
    expect(idOf('Jira')).toBeUndefined();
    expect(idOf('')).toBeUndefined();
  });
});

describe('sourceOptions', () => {
  it('lists only configured connectors with records, with counts, most first', () => {
    const rows = [{ connectors: ['c-pd'] }, { connectors: ['c-pd', 'c-gh'] }, { connectors: [] }];
    expect(sourceOptions(rows, connectors)).toEqual([
      { value: 'c-pd', label: 'PagerDuty', count: 2 },
      { value: 'c-gh', label: 'GitHub (platform)', count: 1 },
    ]);
  });

  it('offers nothing for records whose sources match no connector', () => {
    expect(sourceOptions([{ connectors: [] }], connectors)).toEqual([]);
  });
});

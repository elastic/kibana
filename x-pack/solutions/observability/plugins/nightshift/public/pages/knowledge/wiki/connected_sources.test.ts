/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  connectorMatchValues,
  expandConnectorFilters,
  expandSourceFilters,
  getConnectedSources,
  sourceMatchValues,
} from './connected_sources';

const connector = (id: string, connector_type_id: string, name = id) => ({
  id,
  name,
  connector_type_id,
  is_preconfigured: false,
});

describe('getConnectedSources', () => {
  it('lists no cluster data row until its scan exists', () => {
    expect(getConnectedSources([])).toEqual([]);
  });

  it('lists the cluster data once its scan exists, scanned without a connector', () => {
    expect(getConnectedSources([], { hasDataScan: true })).toEqual([
      {
        key: 'elasticsearch',
        filterValue: 'data',
        name: 'Elasticsearch data',
        scanSource: 'elasticsearch',
        connectorId: 'data',
      },
    ]);
  });

  it('lists one row per connector, filterValue is the id, scanSource stays the type', () => {
    const rows = getConnectedSources(
      [
        connector('c-gh', '.github', 'GitHub'),
        connector('c-pd', '.pagerduty_mcp', 'PagerDuty'),
        connector('c-pd2', '.http', 'Elastic PagerDuty'),
        connector('c-rootly', '.http', 'Rootly'),
        connector('c-es', '.elasticsearch', 'customer-0'),
        connector('c-es2', '.elasticsearch', 'rgonsalk 2026 11 07'),
      ],
      { hasDataScan: true }
    );

    expect(
      rows.map(({ key, filterValue, name, connectorId, scanSource }) => [
        key,
        filterValue,
        name,
        connectorId,
        scanSource,
      ])
    ).toEqual([
      ['elasticsearch', 'data', 'Elasticsearch data', 'data', 'elasticsearch'],
      ['c-gh', 'c-gh', 'GitHub', 'c-gh', 'github'],
      ['c-pd', 'c-pd', 'PagerDuty', 'c-pd', 'pagerduty'],
      ['c-pd2', 'c-pd2', 'Elastic PagerDuty', 'c-pd2', 'pagerduty'],
      ['c-rootly', 'c-rootly', 'Rootly', 'c-rootly', 'rootly'],
      ['c-es', 'c-es', 'customer-0', 'c-es', 'elasticsearch'],
      ['c-es2', 'c-es2', 'rgonsalk 2026 11 07', 'c-es2', 'elasticsearch'],
    ]);
  });

  it('lists Slack without a scan and leaves out connectors that are not knowledge sources', () => {
    const rows = getConnectedSources([
      connector('c-slack', '.slack_api', 'Slack'),
      connector('c-kb', '.http', 'Overview - Production - Kibana APIs'),
    ]);

    expect(rows.map(({ key }) => key)).toEqual(['c-slack']);
    expect(rows[0]).toEqual({
      key: 'c-slack',
      filterValue: 'slack',
      name: 'Slack',
      connectorId: 'c-slack',
    });
  });
});

describe('connectorMatchValues', () => {
  it('returns filterValue, connectorId and name when they differ', () => {
    expect(
      connectorMatchValues({
        key: 'c-es',
        filterValue: 'c-es',
        name: 'customer-0',
        connectorId: 'c-es',
      })
    ).toEqual(['c-es', 'customer-0']);
  });

  it('does not duplicate when filterValue is already the id', () => {
    expect(
      connectorMatchValues({
        key: 'elasticsearch',
        filterValue: 'data',
        connectorId: 'data',
      })
    ).toEqual(['data']);
  });
});

describe('sourceMatchValues', () => {
  it('folds brand scan types into GitHub rows for legacy Source expansion', () => {
    expect(
      sourceMatchValues({
        key: 'c-gh',
        filterValue: 'c-gh',
        name: 'GitHub',
        connectorId: 'c-gh',
        scanSource: 'github',
      })
    ).toEqual(expect.arrayContaining(['c-gh', 'GitHub', 'github']));
  });

  it('does not fold the shared elasticsearch brand into a remote connector name', () => {
    expect(
      sourceMatchValues({
        key: 'c-es',
        filterValue: 'c-es',
        name: 'customer-0',
        connectorId: 'c-es',
        scanSource: 'elasticsearch',
      })
    ).toEqual(['c-es', 'customer-0']);
  });
});

describe('expandConnectorFilters', () => {
  const connected = [
    {
      key: 'c-es',
      filterValue: 'c-es',
      name: 'customer-0',
      connectorId: 'c-es',
      scanSource: 'elasticsearch' as const,
    },
    {
      key: 'c-gh',
      filterValue: 'c-gh',
      name: 'GitHub',
      connectorId: 'c-gh',
      scanSource: 'github' as const,
    },
  ];

  it('expands a selected id to include the connector name', () => {
    expect(expandConnectorFilters(['c-es'], connected)).toEqual(['c-es', 'customer-0']);
  });

  it('expands a selected name to include the connector id', () => {
    expect(expandConnectorFilters(['customer-0'], connected)).toEqual(['customer-0', 'c-es']);
  });

  it('leaves unmatched values alone', () => {
    expect(expandConnectorFilters(['person'], connected)).toEqual(['person']);
  });
});

describe('expandSourceFilters', () => {
  const connected = [
    {
      key: 'c-es',
      filterValue: 'c-es',
      name: 'customer-0',
      connectorId: 'c-es',
      scanSource: 'elasticsearch' as const,
    },
    {
      key: 'c-gh',
      filterValue: 'c-gh',
      name: 'GitHub',
      connectorId: 'c-gh',
      scanSource: 'github' as const,
    },
  ];

  it('keeps a selected brand as a brand', () => {
    expect(expandSourceFilters(['github'], connected)).toEqual(['github']);
  });

  it('maps a legacy connector name to its system brand', () => {
    expect(expandSourceFilters(['GitHub'], connected)).toEqual(['github']);
  });

  it('maps a remote ES connector name to the elasticsearch brand', () => {
    expect(expandSourceFilters(['customer-0'], connected)).toEqual(['elasticsearch']);
  });

  it('leaves unmatched values alone', () => {
    expect(expandSourceFilters(['person'], connected)).toEqual(['person']);
  });
});

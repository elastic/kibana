/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Filter } from '@kbn/es-query';
import { BehaviorSubject } from 'rxjs';
import { getEsqlDiscoverParams } from './get_esql_discover_params';

const esql = 'FROM logs-* | STATS count = COUNT(*) BY host';
const statusFilter: Filter = {
  meta: { key: 'status', type: 'phrase', disabled: false, negate: false },
  query: { match_phrase: { status: 'active' } },
};

const createParentApi = (variableNames: string[]) => {
  const state$ = new BehaviorSubject(undefined);
  const controls = variableNames.map((variableName) => ({
    type: 'esql_control',
    uuid: `${variableName}-control`,
    serializeState: () => ({ variable_name: variableName }),
    applySerializedState: () => undefined,
    anyStateChange$: state$,
    latestState$: state$,
  }));
  return {
    addNewPanel: () => undefined,
    removePanel: () => undefined,
    replacePanel: () => undefined,
    children$: new BehaviorSubject(
      Object.fromEntries(controls.map((control) => [control.uuid, control]))
    ),
  };
};

describe('getEsqlDiscoverParams', () => {
  it('turns the KQL bar and the filters into a WHERE after the source command', () => {
    expect(
      getEsqlDiscoverParams({
        esql,
        query: { query: 'service:orders', language: 'kuery' },
        filters: [statusFilter],
      })
    ).toEqual({
      query: {
        esql: 'FROM logs-*\n| WHERE KQL("""service:orders""") AND `status` : "active" | STATS count = COUNT(*) BY host',
      },
    });
  });

  it('keeps the query as it is when nothing can be translated', () => {
    expect(
      getEsqlDiscoverParams({
        esql,
        query: { esql: 'FROM other' },
        filters: [{ meta: { type: 'custom', key: 'geo', disabled: false, negate: false } }],
      })
    ).toEqual({ query: { esql } });
  });

  it('adds only the dashboard controls the query uses', () => {
    const params = getEsqlDiscoverParams({
      esql: 'FROM logs-* | WHERE host == ?host',
      parentApi: createParentApi(['region', 'host']),
    });

    expect(params.esqlControls).toEqual({
      'host-control': { variable_name: 'host', type: 'esql_control' },
    });
  });

  it('adds no controls when the query uses none', () => {
    expect(getEsqlDiscoverParams({ esql, parentApi: createParentApi(['host']) })).toEqual({
      query: { esql },
    });
  });
});

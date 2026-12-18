/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getDefaultVisibleColumns } from './get_default_visible_columns';

const SHOWN_COLUMNS = ['host.id', 'host.name', 'os.type', 'cloud.account.id', 'last_seen'];

describe('getDefaultVisibleColumns', () => {
  it('shows every column in response order when the type declares no default columns', () => {
    expect(getDefaultVisibleColumns(undefined, SHOWN_COLUMNS)).toEqual(SHOWN_COLUMNS);
  });

  it('shows every column in response order when the declared default columns are empty', () => {
    expect(getDefaultVisibleColumns([], SHOWN_COLUMNS)).toEqual(SHOWN_COLUMNS);
  });

  it('shows the declared default columns in declared order', () => {
    expect(
      getDefaultVisibleColumns(['last_seen', 'host.name', 'cloud.account.id'], SHOWN_COLUMNS)
    ).toEqual(['last_seen', 'host.name', 'cloud.account.id']);
  });

  it('skips a declared default column the response does not have', () => {
    expect(
      getDefaultVisibleColumns(
        ['host.name', 'k8s.deployment.available', 'last_seen'],
        SHOWN_COLUMNS
      )
    ).toEqual(['host.name', 'last_seen']);
  });

  it('shows every column in response order when no declared default column is in the response', () => {
    expect(getDefaultVisibleColumns(['widget.name', 'widget.size'], SHOWN_COLUMNS)).toEqual(
      SHOWN_COLUMNS
    );
  });
});

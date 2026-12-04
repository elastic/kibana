/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { MouseEvent } from 'react';
import type { PanelMessageContext } from './types';
import { MissingDataSourceError } from '../errors/missing_data_source_error';
import { mapMissingDataSource } from './missing_data_source_mapper';

const createContext = (canManageDataViews: boolean) => {
  const navigateToApp = jest.fn();
  const application = {
    capabilities: { management: { kibana: { indexPatterns: canManageDataViews } } },
    getUrlForApp: jest.fn(
      (appId: string, { path }: { path?: string } = {}) => `/app/${appId}${path}`
    ),
    navigateToApp,
  } as unknown as NonNullable<PanelMessageContext['application']>;
  return { application, navigateToApp };
};

const dataViewError = new MissingDataSourceError({ kind: 'dataView', names: ['a'] });

describe('mapMissingDataSource', () => {
  it('links to data views management when the user can manage data views', () => {
    const { application, navigateToApp } = createContext(true);
    const action = mapMissingDataSource(dataViewError, { application })?.primaryAction;

    expect(action?.href).toBe('/app/management/kibana/dataViews');
    action?.onClick?.({} as MouseEvent<HTMLElement>);
    expect(navigateToApp).toHaveBeenCalledWith('management', { path: '/kibana/dataViews' });
  });

  it('omits the action without permission', () => {
    const { application } = createContext(false);
    expect(mapMissingDataSource(dataViewError, { application })?.primaryAction).toBeUndefined();
  });

  it('omits the action without application services', () => {
    expect(mapMissingDataSource(dataViewError)?.primaryAction).toBeUndefined();
  });

  it('omits the action for missing indices', () => {
    const { application } = createContext(true);
    const error = new MissingDataSourceError({ kind: 'index', names: ['logs-*'] });
    expect(mapMissingDataSource(error, { application })?.primaryAction).toBeUndefined();
  });
});

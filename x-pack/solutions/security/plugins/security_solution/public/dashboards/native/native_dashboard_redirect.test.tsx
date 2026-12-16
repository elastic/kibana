/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { encode } from '@kbn/rison';

import { useSecuritySolutionInitialization } from '../../common/components/initialization/use_security_solution_initialization';
import { useSpaceId } from '../../common/hooks/use_space_id';
import { useKibana } from '../../common/lib/kibana';
import {
  ManagedDashboardRedirect,
  NativeDashboardRedirect,
  getGlobalStateFromUrl,
} from './native_dashboard_redirect';

jest.mock('../../common/lib/kibana', () => ({ useKibana: jest.fn() }));
jest.mock('../../common/hooks/use_space_id', () => ({ useSpaceId: jest.fn() }));
jest.mock('../../common/components/initialization/use_security_solution_initialization', () => ({
  useSecuritySolutionInitialization: jest.fn(),
}));

const FLOW_ID = 'init-security-dashboards';
const navigateToApp = jest.fn();
const locatorNavigate = jest.fn();

const renderAt = (element: React.ReactElement, search = '') =>
  render(<MemoryRouter initialEntries={[`/overview${search}`]}>{element}</MemoryRouter>);

describe('getGlobalStateFromUrl', () => {
  it('reads a relative time range, the query and the filters', () => {
    const search = `?timerange=${encode({
      global: {
        linkTo: ['timeline'],
        timerange: { kind: 'relative', from: 'x', to: 'y', fromStr: 'now-7d', toStr: 'now' },
      },
    })}&query=${encode({ query: 'host.name: a', language: 'kuery' })}&filters=${encode([
      { meta: {}, query: { match_all: {} } },
    ])}`;

    expect(getGlobalStateFromUrl(search)).toEqual({
      time_range: { from: 'now-7d', to: 'now' },
      query: { query: 'host.name: a', language: 'kuery' },
      filters: [{ meta: {}, query: { match_all: {} } }],
    });
  });

  it('reads an absolute time range', () => {
    const search = `?timerange=${encode({
      global: {
        timerange: {
          kind: 'absolute',
          from: '2026-12-01T00:00:00.000Z',
          to: '2026-12-02T00:00:00.000Z',
        },
      },
    })}`;

    expect(getGlobalStateFromUrl(search)).toEqual({
      time_range: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z' },
    });
  });

  it('ignores missing, empty and malformed params', () => {
    expect(getGlobalStateFromUrl('')).toEqual({});
    expect(getGlobalStateFromUrl(`?query=${encode({ query: '', language: 'kuery' })}`)).toEqual({});
    expect(getGlobalStateFromUrl('?timerange=(((&filters=!()')).toEqual({});
  });
});

describe('NativeDashboardRedirect', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useKibana as jest.Mock).mockReturnValue({
      services: {
        application: { navigateToApp },
        share: { url: { locators: { get: () => ({ navigate: locatorNavigate }) } } },
      },
    });
  });

  it('opens the dashboards list', () => {
    renderAt(<NativeDashboardRedirect target={{ page: 'list' }} />);

    expect(navigateToApp).toHaveBeenCalledWith('dashboards', { path: '#/list', replace: true });
    expect(locatorNavigate).not.toHaveBeenCalled();
  });

  it('opens a dashboard with the global state of the URL', () => {
    const search = `?query=${encode({ query: 'a', language: 'kuery' })}`;
    renderAt(<NativeDashboardRedirect target={{ page: 'view', dashboardId: 'my-id' }} />, search);

    expect(locatorNavigate).toHaveBeenCalledWith(
      { dashboardId: 'my-id', query: { query: 'a', language: 'kuery' } },
      { replace: true }
    );
  });

  it('opens a new dashboard', () => {
    renderAt(<NativeDashboardRedirect target={{ page: 'create' }} />);

    expect(locatorNavigate).toHaveBeenCalledWith({}, { replace: true });
  });
});

describe('ManagedDashboardRedirect', () => {
  const mockInitialization = (state: object) =>
    (useSecuritySolutionInitialization as jest.Mock).mockReturnValue({ [FLOW_ID]: state });

  beforeEach(() => {
    jest.clearAllMocks();
    (useSpaceId as jest.Mock).mockReturnValue('my-space');
    (useKibana as jest.Mock).mockReturnValue({
      services: {
        application: { navigateToApp },
        share: { url: { locators: { get: () => ({ navigate: locatorNavigate }) } } },
      },
    });
  });

  it('waits for the dashboards to be installed', () => {
    mockInitialization({ loading: true, result: null });

    const { getByTestId } = renderAt(<ManagedDashboardRedirect dashboard="overview" />);

    expect(getByTestId('nativeDashboardRedirect')).toBeInTheDocument();
    expect(useSecuritySolutionInitialization).toHaveBeenCalledWith([FLOW_ID]);
    expect(locatorNavigate).not.toHaveBeenCalled();
    expect(navigateToApp).not.toHaveBeenCalled();
  });

  it('opens the managed dashboard of the space once installed', () => {
    mockInitialization({
      loading: false,
      result: {
        status: 'ready',
        payload: { install_status: 'installed', dashboard_ids: ['security-overview-my-space'] },
      },
    });

    renderAt(<ManagedDashboardRedirect dashboard="overview" />);

    expect(locatorNavigate).toHaveBeenCalledWith(
      { dashboardId: 'security-overview-my-space' },
      { replace: true }
    );
  });

  it('opens the dashboards list when the dashboard is not installed', () => {
    mockInitialization({ loading: false, result: { status: 'error', error: 'failed' } });

    renderAt(<ManagedDashboardRedirect dashboard="detectionResponse" />);

    expect(navigateToApp).toHaveBeenCalledWith('dashboards', { path: '#/list', replace: true });
  });
});

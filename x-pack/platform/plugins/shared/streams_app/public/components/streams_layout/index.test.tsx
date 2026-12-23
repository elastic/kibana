/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { AppHeaderTab } from '@kbn/app-header';
import { useKibana } from '../../hooks/use_kibana';
import { useStreamsAppParams } from '../../hooks/use_streams_app_params';
import { useStreamsAppRouter } from '../../hooks/use_streams_app_router';
import { CLASSIC_TAB_ORIGIN_KEY } from '../../hooks/use_streams_home_link';
import { useStreamsPrivileges } from '../../hooks/use_streams_privileges';
import { useTimeRange } from '../../hooks/use_time_range';
import { useUnitCheck, type UnitCheck } from './use_unit_check';
import { StreamsLayout } from '.';

const mockTabMounted = jest.fn();
const mockHeaderProps = jest.fn();

jest.mock('../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));
jest.mock('../../hooks/use_streams_app_params', () => ({ useStreamsAppParams: jest.fn() }));
jest.mock('../../hooks/use_streams_app_router', () => ({ useStreamsAppRouter: jest.fn() }));
jest.mock('../../hooks/use_streams_privileges', () => ({ useStreamsPrivileges: jest.fn() }));
jest.mock('../../hooks/use_time_range', () => ({ useTimeRange: jest.fn() }));
jest.mock('./use_unit_check', () => ({ useUnitCheck: jest.fn() }));
jest.mock('./unit_not_found_prompt', () => ({
  UnitNotFoundPrompt: ({ unitId }: { unitId: string }) => (
    <div data-test-subj="streamsUnitNotFoundPrompt">{unitId}</div>
  ),
}));
jest.mock('../redirect_to', () => ({
  RedirectTo: ({ path, params }: { path: string; params?: unknown }) => (
    <div data-test-subj="redirectTo" data-path={path} data-params={JSON.stringify(params)} />
  ),
}));
jest.mock('./tabs', () => {
  const { useEffect } = jest.requireActual('react');
  const createTab = (id: string) => ({
    label: id,
    techPreview: true,
    Component: () => {
      useEffect(() => {
        mockTabMounted(id);
      }, []);
      return <div data-test-subj={`streamsLayoutTabContent-${id}`} />;
    },
  });
  return {
    streamsLayoutTabs: {
      map: createTab('map'),
      sources: createTab('sources'),
      destinations: createTab('destinations'),
      classic: {
        label: 'classic',
        ownsHeader: true,
        Component: ({ tabs }: { tabs?: AppHeaderTab[] }) => (
          <div data-test-subj="streamsLayoutTabContent-classic">{tabs?.length}</div>
        ),
      },
    },
  };
});
jest.mock('../streams_app_page_template', () => ({
  StreamsAppHeader: (props: { tabs?: AppHeaderTab[] }) => {
    mockHeaderProps(props);
    return <div data-test-subj="streamsLayoutHeader">{props.tabs?.length ?? 0}</div>;
  },
  StreamsAppPageTemplate: {
    Body: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    EmptyPrompt: ({
      icon,
      'data-test-subj': dataTestSubj,
    }: {
      icon?: React.ReactNode;
      'data-test-subj'?: string;
    }) => <div data-test-subj={dataTestSubj}>{icon}</div>,
  },
}));

const telemetryClient = {
  setUnitContext: jest.fn(),
  clearUnitContext: jest.fn(),
  trackPageViewed: jest.fn(),
};

const link = jest.fn((path: string, params: unknown) => JSON.stringify({ path, params }));

const setup = ({
  unitId = 'edge',
  tab = 'sources',
  check = 'ready',
  v2 = true,
  legacy = true,
  manage = false,
}: {
  unitId?: string;
  tab?: string;
  check?: UnitCheck;
  v2?: boolean;
  legacy?: boolean;
  manage?: boolean;
}) => {
  jest
    .mocked(useStreamsAppParams)
    .mockReturnValue({ path: { unitId, tab } } as ReturnType<typeof useStreamsAppParams>);
  jest
    .mocked(useStreamsAppRouter)
    .mockReturnValue({ link } as unknown as ReturnType<typeof useStreamsAppRouter>);
  jest
    .mocked(useTimeRange)
    .mockReturnValue({ rangeFrom: 'now-15m', rangeTo: 'now' } as ReturnType<typeof useTimeRange>);
  jest.mocked(useStreamsPrivileges).mockReturnValue({
    access: { v2, legacy },
    v2: { manage },
  } as unknown as ReturnType<typeof useStreamsPrivileges>);
  jest.mocked(useUnitCheck).mockReturnValue(check);
  jest.mocked(useKibana).mockReturnValue({
    services: { telemetryClient },
  } as unknown as ReturnType<typeof useKibana>);
};

const renderLayout = (options: Parameters<typeof setup>[0]) => {
  setup(options);
  return render(<StreamsLayout />);
};

describe('StreamsLayout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    sessionStorage.clear();
  });

  it('redirects to / without V2 access', () => {
    renderLayout({ v2: false });

    expect(screen.getByTestId('redirectTo')).toHaveAttribute('data-path', '/');
  });

  it('shows a spinner and no tabs while the unit is checked', () => {
    renderLayout({ check: 'checking' });

    expect(screen.getByTestId('streamsUnitCheckLoading')).toBeInTheDocument();
    expect(screen.getByTestId('streamsLayoutHeader')).toHaveTextContent('0');
    expect(screen.queryByTestId('streamsLayoutTabContent-sources')).not.toBeInTheDocument();
  });

  it('shows the not-found prompt and no tabs for a missing unit', () => {
    renderLayout({ check: 'notFound', unitId: 'edge' });

    expect(screen.getByTestId('streamsUnitNotFoundPrompt')).toHaveTextContent('edge');
    expect(screen.getByTestId('streamsLayoutHeader')).toHaveTextContent('0');
    expect(screen.queryByTestId('streamsLayoutTabContent-sources')).not.toBeInTheDocument();
  });

  it('redirects an unknown tab to Classic with Streams access', () => {
    renderLayout({ check: 'notFound', tab: 'bogus' });

    expect(screen.getByTestId('redirectTo')).toHaveAttribute(
      'data-params',
      JSON.stringify({ path: { tab: 'classic' } })
    );
    expect(screen.queryByTestId('streamsUnitNotFoundPrompt')).not.toBeInTheDocument();
  });

  it('redirects an unknown tab to the map without Streams access', () => {
    renderLayout({ check: 'notFound', tab: 'bogus', legacy: false });

    expect(screen.getByTestId('redirectTo')).toHaveAttribute(
      'data-params',
      JSON.stringify({ path: { tab: 'map' } })
    );
  });

  it('renders the classic tab with its own header and without a unit check', () => {
    renderLayout({ tab: 'classic', check: 'checking' });

    expect(screen.getByTestId('streamsLayoutTabContent-classic')).toHaveTextContent('4');
    expect(screen.queryByTestId('streamsLayoutHeader')).not.toBeInTheDocument();
    expect(screen.queryByTestId('streamsUnitCheckLoading')).not.toBeInTheDocument();
  });

  it('remembers the Classic tab as the return target', () => {
    renderLayout({ tab: 'classic' });

    expect(sessionStorage.getItem(CLASSIC_TAB_ORIGIN_KEY)).toBe('edge');
  });

  it('forgets the Classic tab when another layout tab is open', () => {
    sessionStorage.setItem(CLASSIC_TAB_ORIGIN_KEY, 'edge');
    renderLayout({ tab: 'map' });

    expect(sessionStorage.getItem(CLASSIC_TAB_ORIGIN_KEY)).toBeNull();
  });

  it('hides the classic tab without Streams access', () => {
    renderLayout({ tab: 'map', legacy: false });

    expect(screen.getByTestId('streamsLayoutHeader')).toHaveTextContent('3');
  });

  it('redirects the classic tab to the map without Streams access', () => {
    renderLayout({ tab: 'classic', legacy: false });

    expect(screen.getByTestId('redirectTo')).toHaveAttribute(
      'data-params',
      JSON.stringify({ path: { tab: 'map' } })
    );
    expect(screen.queryByTestId('streamsLayoutTabContent-classic')).not.toBeInTheDocument();
  });

  it('marks only the new tabs as technical preview', () => {
    renderLayout({ tab: 'map' });

    const { tabs } = mockHeaderProps.mock.calls.at(-1)[0] as { tabs: AppHeaderTab[] };
    const badges = Object.fromEntries(tabs.map(({ id, badge }) => [id, badge]));
    const techPreviewBadge = { iconType: 'flask', tooltip: 'Technical preview' };

    expect(badges).toEqual({
      map: techPreviewBadge,
      sources: techPreviewBadge,
      destinations: techPreviewBadge,
      classic: undefined,
    });
  });

  it('renders the tab and unit scoped tab links for a found unit', () => {
    renderLayout({ unitId: 'edge', tab: 'sources' });

    expect(screen.getByTestId('streamsLayoutTabContent-sources')).toBeInTheDocument();
    expect(screen.getByTestId('streamsLayoutHeader')).toHaveTextContent('4');
    expect(link).toHaveBeenCalledWith(
      '/v2/unit/{unitId}/{tab}',
      expect.objectContaining({ path: { unitId: 'edge', tab: 'map' } })
    );
  });

  it('remounts the tab when the unit changes', () => {
    setup({ unitId: 'edge', tab: 'sources' });
    const { rerender } = render(<StreamsLayout />);
    setup({ unitId: 'default', tab: 'sources' });
    rerender(<StreamsLayout />);

    expect(mockTabMounted).toHaveBeenCalledTimes(2);
  });

  describe('unit telemetry context', () => {
    it('sets the unit context on mount, updates it when the unit changes and clears it on unmount', () => {
      setup({ unitId: 'edge', tab: 'sources', manage: true });
      const { rerender, unmount } = render(<StreamsLayout />);

      expect(telemetryClient.setUnitContext).toHaveBeenLastCalledWith({
        unitId: 'edge',
        canManage: true,
      });

      setup({ unitId: 'default', tab: 'sources', manage: true });
      rerender(<StreamsLayout />);

      expect(telemetryClient.setUnitContext).toHaveBeenLastCalledWith({
        unitId: 'default',
        canManage: true,
      });

      unmount();
      expect(telemetryClient.clearUnitContext).toHaveBeenCalled();
    });

    it('reports a viewer as not able to manage', () => {
      renderLayout({ manage: false });

      expect(telemetryClient.setUnitContext).toHaveBeenLastCalledWith({
        unitId: 'edge',
        canManage: false,
      });
    });

    it('does not set the unit context when the user has no V2 access', () => {
      renderLayout({ v2: false });

      expect(telemetryClient.setUnitContext).not.toHaveBeenCalled();
    });
  });

  describe('page views', () => {
    it('reports one page view per shown tab', () => {
      setup({ tab: 'map' });
      const { rerender } = render(<StreamsLayout />);
      setup({ tab: 'sources' });
      rerender(<StreamsLayout />);

      expect(telemetryClient.trackPageViewed.mock.calls).toEqual([
        [{ page: 'map' }],
        [{ page: 'sources' }],
      ]);
    });

    it('reports again when the user comes back to a tab they already saw', () => {
      setup({ tab: 'map' });
      const { rerender } = render(<StreamsLayout />);
      setup({ tab: 'sources' });
      rerender(<StreamsLayout />);
      setup({ tab: 'map' });
      rerender(<StreamsLayout />);

      expect(telemetryClient.trackPageViewed).toHaveBeenCalledTimes(3);
    });

    it('reports again after a missing unit, but not for a plain rerender or a flyout change', () => {
      setup({ tab: 'map' });
      const { rerender } = render(<StreamsLayout />);
      rerender(<StreamsLayout />);
      setup({ tab: 'map' });
      rerender(<StreamsLayout />);
      expect(telemetryClient.trackPageViewed).toHaveBeenCalledTimes(1);

      setup({ unitId: 'missing', tab: 'map', check: 'notFound' });
      rerender(<StreamsLayout />);
      setup({ tab: 'map' });
      rerender(<StreamsLayout />);

      expect(telemetryClient.trackPageViewed).toHaveBeenCalledTimes(2);
    });

    it('does not report twice when the check runs again for the same unit', () => {
      setup({ tab: 'map' });
      const { rerender } = render(<StreamsLayout />);
      setup({ tab: 'map', check: 'checking' });
      rerender(<StreamsLayout />);
      setup({ tab: 'map' });
      rerender(<StreamsLayout />);

      expect(telemetryClient.trackPageViewed).toHaveBeenCalledTimes(1);
    });

    it('reports one page view when a flyout opens and only the URL query changes', () => {
      setup({ tab: 'map' });
      const { rerender } = render(<StreamsLayout />);
      setup({ tab: 'map' });
      rerender(<StreamsLayout />);

      expect(telemetryClient.trackPageViewed).toHaveBeenCalledTimes(1);
    });

    it('reports one page view per mount under StrictMode', () => {
      setup({ tab: 'map' });
      render(
        <React.StrictMode>
          <StreamsLayout />
        </React.StrictMode>
      );

      expect(telemetryClient.trackPageViewed).toHaveBeenCalledTimes(1);
    });

    it('reports nothing for a tab that redirects', () => {
      renderLayout({ tab: 'bogus' });
      renderLayout({ tab: 'classic', legacy: false });

      expect(telemetryClient.trackPageViewed).not.toHaveBeenCalled();
    });

    it('reports nothing without V2 access', () => {
      renderLayout({ v2: false, tab: 'map' });

      expect(telemetryClient.trackPageViewed).not.toHaveBeenCalled();
    });

    it('reports nothing and sets no unit context for a missing unit', () => {
      renderLayout({ tab: 'map', check: 'notFound' });

      expect(telemetryClient.trackPageViewed).not.toHaveBeenCalled();
      expect(telemetryClient.setUnitContext).not.toHaveBeenCalled();
    });

    it('reports once, after the unit check says ready', () => {
      setup({ tab: 'map', check: 'checking' });
      const { rerender } = render(<StreamsLayout />);
      expect(telemetryClient.trackPageViewed).not.toHaveBeenCalled();
      expect(telemetryClient.setUnitContext).not.toHaveBeenCalled();

      setup({ tab: 'map', check: 'ready' });
      rerender(<StreamsLayout />);

      expect(telemetryClient.trackPageViewed).toHaveBeenCalledTimes(1);
      expect(telemetryClient.trackPageViewed).toHaveBeenCalledWith({ page: 'map' });
      expect(telemetryClient.setUnitContext).toHaveBeenCalledTimes(1);
    });

    it('reports the classic tab while the unit check runs', () => {
      renderLayout({ tab: 'classic', check: 'checking' });

      expect(telemetryClient.trackPageViewed).toHaveBeenCalledWith({ page: 'classic' });
      expect(telemetryClient.setUnitContext).toHaveBeenCalledTimes(1);
    });

    it('reports the classic tab', () => {
      renderLayout({ tab: 'classic' });

      expect(telemetryClient.trackPageViewed).toHaveBeenCalledWith({ page: 'classic' });
    });
  });
});

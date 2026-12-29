/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { waitForEuiPopoverOpen } from '@elastic/eui/es/test/rtl';
import type { DataView } from '@kbn/data-views-plugin/common';
import { getMockPresentationContainer } from '@kbn/presentation-publishing/interfaces/containers/mocks';
import type {
  PublishesDataSources,
  PublishesViewMode,
  ViewMode,
} from '@kbn/presentation-publishing';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { BehaviorSubject, map } from 'rxjs';
import type { FrequentCompatibilityChangeAction } from '@kbn/ui-actions-plugin/public';
import { uiActions } from '../../kibana_services';
import * as openCustomizePanel from '../../ui_actions/customize_panel_action/open_customize_panel';
import type { DefaultPresentationPanelApi, PresentationPanelProps } from './types';
import { EuiThemeProvider } from '@elastic/eui';
import { ON_OPEN_PANEL_MENU } from '@kbn/ui-actions-plugin/common/trigger_ids';
import { PresentationPanel } from './presentation_panel';

describe('Presentation panel', () => {
  const defaultProps = {
    Component: () => (
      <div data-test-subj="testPresentationPanelInternalComponent">This is a test component</div>
    ),
    componentApi: { uuid: 'test' },
    componentInternalApi: {
      setVisibility: () => {},
    },
  };

  const editPanelSpy = jest.spyOn(openCustomizePanel, 'openCustomizePanelFlyout');

  const renderPresentationPanel = async (props: PresentationPanelProps) => {
    render(<PresentationPanel {...props} />);
    await waitFor(() => {
      expect(screen.getByTestId('embeddablePanel')).toBeInTheDocument();
    });
  };

  it('renders internal component', async () => {
    renderPresentationPanel(defaultProps);
    await waitFor(() =>
      expect(screen.getByTestId('testPresentationPanelInternalComponent')).toBeInTheDocument()
    );
  });

  it('renders a blocking error when one is present', async () => {
    const api: DefaultPresentationPanelApi = {
      uuid: 'test',
      blockingError$: new BehaviorSubject<Error | undefined>(new Error('UH OH')),
    };
    render(
      <EuiThemeProvider>
        <PresentationPanel {...defaultProps} componentApi={api} />
      </EuiThemeProvider>
    );
    await waitFor(() => expect(screen.getByTestId('embeddableError')).toBeInTheDocument());
  });

  it('renders error boundary when internal component throws during rendering', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => null);
    function ComponentThatThrows() {
      throw new Error('simulated error during rendering');
      return <div />;
    }
    render(<PresentationPanel {...defaultProps} Component={ComponentThatThrows} />);
    await waitFor(() => expect(screen.getByTestId('euiErrorBoundary')).toBeInTheDocument());
  });

  describe('actions', () => {
    afterEach(() => {
      jest.clearAllMocks();
      jest.mocked(uiActions.getFrequentlyChangingActionsForTrigger).mockResolvedValue([]);
    });

    const mockAction = (id: string) => ({
      isCompatible: jest.fn().mockResolvedValue(true),
      getDisplayName: () => id,
      getIconType: jest.fn(),
      execute: jest.fn(),
      id,
    });

    it('gets compatible actions for the given API', async () => {
      const api: DefaultPresentationPanelApi = {
        uuid: 'test',
        title$: new BehaviorSubject<string | undefined>('superTest'),
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      expect(uiActions.getTriggerCompatibleActions).toHaveBeenCalledWith(ON_OPEN_PANEL_MENU, {
        embeddable: api,
      });
      expect(uiActions.getTriggerCompatibleActions).toHaveBeenCalledWith('PANEL_BADGE_TRIGGER', {
        embeddable: api,
      });
    });

    it('calls the custom getActions function when one is provided', async () => {
      const getActions = jest.fn().mockReturnValue([]);
      await renderPresentationPanel({
        ...defaultProps,
        getActions,
      });
      expect(getActions).toHaveBeenCalledTimes(2);
      expect(uiActions.getTriggerCompatibleActions).toHaveBeenCalledTimes(0);
    });

    it('does not show actions which are disabled by the API', async () => {
      const api: DefaultPresentationPanelApi = {
        uuid: 'test',
        disabledActionIds$: new BehaviorSubject<string[] | undefined>(['actionA']),
      };
      const getActions = jest.fn().mockReturnValue([mockAction('actionA'), mockAction('actionB')]);
      await renderPresentationPanel({
        ...defaultProps,
        getActions,
        componentApi: api,
      });
      await userEvent.click(screen.getByTestId('embeddablePanelToggleMenuIcon'));
      await waitForEuiPopoverOpen();
      await waitFor(() => {
        expect(screen.getByTestId('embeddablePanelContextMenuOpen')).toBeInTheDocument();
        expect(screen.getByTestId('presentationPanelContextMenuItems')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('embeddablePanelAction-actionB')).toBeInTheDocument();
      expect(screen.queryByTestId('embeddablePanelAction-actionA')).not.toBeInTheDocument();
    });

    it('keeps a quick action that becomes compatible while the compatible actions are loading', async () => {
      const canOpenInDiscover$ = new BehaviorSubject<boolean>(false);
      const discoverAction: FrequentCompatibilityChangeAction = {
        id: 'ACTION_OPEN_IN_DISCOVER',
        type: 'ACTION_OPEN_IN_DISCOVER',
        getDisplayName: () => 'Explore in Discover',
        getIconType: () => undefined,
        execute: jest.fn(),
        isCompatible: jest.fn(async () => canOpenInDiscover$.getValue()),
        couldBecomeCompatible: () => true,
        getCompatibilityChangesSubject: () => canOpenInDiscover$.pipe(map(() => undefined)),
      };
      jest
        .mocked(uiActions.getFrequentlyChangingActionsForTrigger)
        .mockResolvedValue([discoverAction]);

      let resolveCompatibleActions: (
        actions: Array<ReturnType<typeof mockAction>>
      ) => void = () => {};
      const compatibleActions = new Promise<Array<ReturnType<typeof mockAction>>>((resolve) => {
        resolveCompatibleActions = resolve;
      });
      const getActions = jest.fn().mockReturnValue(compatibleActions);

      const api: DefaultPresentationPanelApi & PublishesViewMode = {
        uuid: 'test',
        viewMode$: new BehaviorSubject<ViewMode>('edit'),
      };
      await renderPresentationPanel({ ...defaultProps, getActions, componentApi: api });
      await waitFor(() => expect(discoverAction.isCompatible).toHaveBeenCalled());
      expect(getActions).toHaveBeenCalled();

      act(() => canOpenInDiscover$.next(true));
      await screen.findByTestId('embeddablePanelAction-ACTION_OPEN_IN_DISCOVER');

      // The snapshot was taken before the action became compatible, so it does not include it.
      await act(async () => resolveCompatibleActions([mockAction('contextMenuAction')]));
      await waitFor(() =>
        expect(screen.getByTestId('hover-actions-test')).toHaveAttribute(
          'data-actions-loading',
          'false'
        )
      );
      expect(
        screen.getByTestId('embeddablePanelAction-ACTION_OPEN_IN_DISCOVER')
      ).toBeInTheDocument();
    });

    it('shows badges', async () => {
      const testAction = mockAction('testAction');
      const getActions = jest.fn().mockReturnValue([testAction]);
      await renderPresentationPanel({
        ...defaultProps,
        getActions,
      });
      expect(screen.queryByTestId('embeddablePanelBadge-testAction')).toBeInTheDocument();
    });

    it('does not show badges when showBadges is false', async () => {
      const testAction = mockAction('testAction');
      const getActions = jest.fn().mockReturnValue([testAction]);
      await renderPresentationPanel({
        ...defaultProps,
        getActions,
        showBadges: false,
      });
      expect(screen.queryByTestId('embeddablePanelBadge-testAction')).not.toBeInTheDocument();
    });
  });

  describe('titles', () => {
    it('renders the panel title from the api and not the default title', async () => {
      const api: DefaultPresentationPanelApi = {
        uuid: 'test',
        title$: new BehaviorSubject<string | undefined>('SUPER TITLE'),
        defaultTitle$: new BehaviorSubject<string | undefined>('SO Title'),
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      await waitFor(() => {
        expect(screen.getByTestId('embeddablePanelTitle')).toHaveTextContent('SUPER TITLE');
      });
    });

    it('renders the default title from the api when a panel title is not provided', async () => {
      const api: DefaultPresentationPanelApi = {
        uuid: 'test',
        defaultTitle$: new BehaviorSubject<string | undefined>('SO Title'),
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      await waitFor(() => {
        expect(screen.getByTestId('embeddablePanelTitle')).toHaveTextContent('SO Title');
      });
    });

    it("does not render an info icon when the api doesn't provide a panel description or default description", async () => {
      const api: DefaultPresentationPanelApi = {
        uuid: 'test',
        title$: new BehaviorSubject<string | undefined>('SUPER TITLE'),
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      await waitFor(() => {
        expect(screen.queryByTestId('embeddablePanelTitleDescriptionIcon')).toBe(null);
      });
    });

    it('renders an info icon when the api provides a panel description', async () => {
      const api: DefaultPresentationPanelApi = {
        uuid: 'test',
        title$: new BehaviorSubject<string | undefined>('SUPER TITLE'),
        description$: new BehaviorSubject<string | undefined>('SUPER DESCRIPTION'),
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      await waitFor(() => {
        expect(screen.getByTestId('embeddablePanelTitleDescriptionIcon')).toBeInTheDocument();
      });
    });

    it('renders an info icon when the api provides a default description', async () => {
      const api: DefaultPresentationPanelApi = {
        uuid: 'test',
        title$: new BehaviorSubject<string | undefined>('SUPER TITLE'),
        defaultDescription$: new BehaviorSubject<string | undefined>('SO Description'),
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      await waitFor(() => {
        expect(screen.getByTestId('embeddablePanelTitleDescriptionIcon')).toBeInTheDocument();
      });
    });

    it('does not render a title when in view mode when the provided title is blank', async () => {
      const api: DefaultPresentationPanelApi & PublishesViewMode = {
        uuid: 'test',
        title$: new BehaviorSubject<string | undefined>(''),
        viewMode$: new BehaviorSubject<ViewMode>('view'),
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      expect(screen.queryByTestId('presentationPanelTitle')).not.toBeInTheDocument();
    });

    it('does not render a title when in edit mode and the provided title is blank', async () => {
      const api: DefaultPresentationPanelApi & PublishesDataSources & PublishesViewMode = {
        uuid: 'test',
        title$: new BehaviorSubject<string | undefined>(''),
        viewMode$: new BehaviorSubject<ViewMode>('edit'),
        dataSources$: new BehaviorSubject<DataView[] | undefined>([]),
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      expect(screen.queryByTestId('presentationPanelTitle')).not.toBeInTheDocument();
    });

    it('opens customize panel flyout on title click when in edit mode', async () => {
      editPanelSpy.mockClear();

      const api: DefaultPresentationPanelApi & PublishesDataSources & PublishesViewMode = {
        uuid: 'test',
        isCustomizable: true,
        title$: new BehaviorSubject<string | undefined>('TITLE'),
        viewMode$: new BehaviorSubject<ViewMode>('edit'),
        dataSources$: new BehaviorSubject<DataView[] | undefined>([]),
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      await waitFor(() => {
        expect(screen.getByTestId('embeddablePanelTitle')).toBeInTheDocument();
      });
      const titleElement = screen.getByTestId('embeddablePanelTitle');
      expect(titleElement).toHaveTextContent('TITLE');
      expect(titleElement.nodeName).toBe('BUTTON');

      await userEvent.click(titleElement);
      expect(editPanelSpy).toHaveBeenCalled();
    });

    it('does not open customize panel flyout on title click when panel is not customizable', async () => {
      editPanelSpy.mockClear();

      const api: DefaultPresentationPanelApi & PublishesDataSources & PublishesViewMode = {
        uuid: 'test',
        isCustomizable: false,
        title$: new BehaviorSubject<string | undefined>('TITLE'),
        viewMode$: new BehaviorSubject<ViewMode>('edit'),
        dataSources$: new BehaviorSubject<DataView[] | undefined>([]),
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      await waitFor(() => {
        expect(screen.getByTestId('embeddablePanelTitle')).toBeInTheDocument();
      });
      const titleElement = screen.getByTestId('embeddablePanelTitle');
      expect(titleElement).toHaveTextContent('TITLE');
      expect(titleElement.nodeName).toBe('SPAN');

      await userEvent.click(titleElement);
      expect(editPanelSpy).not.toHaveBeenCalled();
    });

    it('does not show title customize link in view mode', async () => {
      editPanelSpy.mockClear();

      const api: DefaultPresentationPanelApi & PublishesDataSources & PublishesViewMode = {
        uuid: 'test',
        isCustomizable: true,
        title$: new BehaviorSubject<string | undefined>('SUPER TITLE'),
        viewMode$: new BehaviorSubject<ViewMode>('view'),
        dataSources$: new BehaviorSubject<DataView[] | undefined>([]),
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      await waitFor(() => {
        expect(screen.getByTestId('embeddablePanelTitle')).toBeInTheDocument();
      });
      const titleElement = screen.getByTestId('embeddablePanelTitle');
      expect(titleElement).toHaveTextContent('SUPER TITLE');
      expect(titleElement.nodeName).toBe('SPAN');

      await userEvent.click(titleElement);
      expect(editPanelSpy).not.toHaveBeenCalled();
    });

    it('hides title in view mode when API hide title option is true', async () => {
      const api: DefaultPresentationPanelApi & PublishesViewMode = {
        uuid: 'test',
        title$: new BehaviorSubject<string | undefined>('SUPER TITLE'),
        hideTitle$: new BehaviorSubject<boolean | undefined>(true),
        viewMode$: new BehaviorSubject<ViewMode>('view'),
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      expect(screen.queryByTestId('presentationPanelTitle')).not.toBeInTheDocument();
    });

    it('hides title in edit mode when API hide title option is true', async () => {
      const api: DefaultPresentationPanelApi & PublishesViewMode = {
        uuid: 'test',
        title$: new BehaviorSubject<string | undefined>('SUPER TITLE'),
        hideTitle$: new BehaviorSubject<boolean | undefined>(true),
        viewMode$: new BehaviorSubject<ViewMode>('edit'),
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      expect(screen.queryByTestId('presentationPanelTitle')).not.toBeInTheDocument();
    });

    it('hides title in view mode when parent hide title option is true', async () => {
      const api: DefaultPresentationPanelApi & PublishesViewMode = {
        uuid: 'test',
        title$: new BehaviorSubject<string | undefined>('SUPER TITLE'),
        viewMode$: new BehaviorSubject<ViewMode>('view'),
        parentApi: {
          viewMode$: new BehaviorSubject<ViewMode>('view'),
          ...getMockPresentationContainer(),
        },
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      expect(screen.queryByTestId('presentationPanelTitle')).not.toBeInTheDocument();
    });

    it('hides title in edit mode when parent hide title option is true', async () => {
      const api: DefaultPresentationPanelApi & PublishesViewMode = {
        uuid: 'test',
        title$: new BehaviorSubject<string | undefined>('SUPER TITLE'),
        viewMode$: new BehaviorSubject<ViewMode>('edit'),
        parentApi: {
          viewMode$: new BehaviorSubject<ViewMode>('edit'),
          ...getMockPresentationContainer(),
        },
      };
      await renderPresentationPanel({
        ...defaultProps,
        componentApi: api,
      });
      expect(screen.queryByTestId('presentationPanelTitle')).not.toBeInTheDocument();
    });

    it('passes titleHighlight prop through to PresentationPanelHeader', async () => {
      const api: DefaultPresentationPanelApi = {
        uuid: 'test',
        title$: new BehaviorSubject<string | undefined>('CPU Usage'),
      };
      const { container } = render(
        <EuiThemeProvider>
          <PresentationPanel {...defaultProps} componentApi={api} titleHighlight="cpu" />;
        </EuiThemeProvider>
      );
      await waitFor(() => {
        expect(screen.getByTestId('embeddablePanelTitle')).toBeInTheDocument();
      });
      await waitFor(() => {
        const mark = container.querySelector('mark');
        expect(mark).toBeInTheDocument();
      });
    });
  });
});

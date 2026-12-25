/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { pick } from 'lodash';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { waitFor } from '@testing-library/react';

import {
  ControlValuesSource,
  DEFAULT_DSL_OPTIONS_LIST_STATE,
  DEFAULT_ESQL_OPTIONS_LIST_STATE,
  DEFAULT_PINNED_CONTROL_STATE,
  ESQL_CONTROL,
} from '@kbn/controls-constants';
import { ESQLVariableType } from '@kbn/esql-types';
import type { DefaultEmbeddableApi } from '@kbn/embeddable-plugin/public';
import type {
  HasLibraryTransforms,
  PhaseEvent,
  PublishingSubject,
} from '@kbn/presentation-publishing';
import { initializeTitleManager } from '@kbn/presentation-publishing';

import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import { getSampleDashboardState } from '../../mocks';
import { initializeHistoryManager } from '../history_manager';
import { reportPanelsRemoved } from '../telemetry/report_panels_removed';
import type { initializeTrackPanel } from '../track_panel';
import type { initializeViewModeManager } from '../view_mode_manager';
import { deserializeLayout } from '../../../common/dashboard_state/layout/deserialize_layout';
import { initializeLayoutManager } from './layout_manager';

jest.mock('../telemetry/report_panels_removed');

jest.mock('uuid', () => ({
  v4: jest.fn().mockReturnValue('54321'),
}));

// disable distinctUntilChanged for the sake of testing
jest.mock('rxjs', () => ({
  ...jest.requireActual('rxjs'),
  distinctUntilChanged: () => (v: any) => v, // pass through the value without filtering
}));

const trackPanelMock = {
  setScrollToPanelId: jest.fn(),
  setHighlightPanelId: jest.fn(),
  scrollToBottom$: { next: jest.fn() },
} as unknown as ReturnType<typeof initializeTrackPanel>['api'];

const viewModeManagerMock = { api: { viewMode$: new BehaviorSubject('view') } } as ReturnType<
  typeof initializeViewModeManager
>;

describe('layout manager', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const PANEL_ONE_ID = 'panelOne';

  const panel1 = {
    grid: { w: 1, h: 1, x: 0, y: 0 },
    type: 'testPanelType',
    config: { title: 'Panel One' },
    id: PANEL_ONE_ID,
  };

  const pinnedControls = [
    {
      ...DEFAULT_PINNED_CONTROL_STATE,
      id: 'control1',
      type: 'options_list_control',
      config: {
        ...DEFAULT_DSL_OPTIONS_LIST_STATE,
        values_source: ControlValuesSource.FIELD,
        data_view_id: '',
        field_name: '',
      },
    },
    {
      ...DEFAULT_PINNED_CONTROL_STATE,
      id: 'control2',
      type: 'options_list_control',
      config: {
        ...DEFAULT_DSL_OPTIONS_LIST_STATE,
        values_source: ControlValuesSource.FIELD,
        data_view_id: '',
        field_name: '',
      },
    },
  ] as DashboardState['pinned_panels'];

  const titleManager = initializeTitleManager(panel1.config);
  const panel1Api: DefaultEmbeddableApi = {
    type: 'testPanelType',
    uuid: PANEL_ONE_ID,
    phase$: {} as unknown as PublishingSubject<PhaseEvent | undefined>,
    ...titleManager.api,
    anyStateChange$: of(),
    latestState$: of(panel1.config),
    serializeState: () => titleManager.getLatestState(),
    applySerializedState: jest.fn(),
  };

  const section1 = {
    title: 'Section one',
    collapsed: false,
    id: 'section1',
    grid: {
      y: 1,
    },
    panels: [panel1],
  };

  test('can register child APIs', () => {
    const layoutManager = initializeLayoutManager(
      viewModeManagerMock,
      [panel1],
      [],
      trackPanelMock
    );
    layoutManager.api.registerChildApi(panel1Api);
    expect(layoutManager.api.children$.getValue()[PANEL_ONE_ID]).toBe(panel1Api);
  });

  test('should apply incoming serialized child state during reset when supported', async () => {
    const layoutManager = initializeLayoutManager(
      viewModeManagerMock,
      [panel1],
      [],
      trackPanelMock
    );
    const applySerializedState = jest.fn().mockResolvedValue(undefined);

    layoutManager.api.registerChildApi({
      ...panel1Api,
      applySerializedState,
      hasUnsavedChanges$: new BehaviorSubject(false),
    } as DefaultEmbeddableApi);

    await layoutManager.internalApi.reset(
      getSampleDashboardState({
        panels: [{ ...panel1, config: { title: 'Updated title' } }],
        pinned_panels: [],
      })
    );

    expect(applySerializedState).toHaveBeenCalledWith({ title: 'Updated title' });
  });

  test('should ignore child state application when child does not support it', async () => {
    const layoutManager = initializeLayoutManager(
      viewModeManagerMock,
      [panel1],
      [],
      trackPanelMock
    );
    layoutManager.api.registerChildApi({
      ...panel1Api,
      hasUnsavedChanges$: new BehaviorSubject(false),
    } as DefaultEmbeddableApi);

    await layoutManager.internalApi.reset(
      getSampleDashboardState({
        panels: [{ ...panel1, config: { title: 'Updated title' } }],
        pinned_panels: [],
      })
    );

    expect(layoutManager.api.children$.getValue()[PANEL_ONE_ID]).toBeDefined();
  });

  test('should append incoming embeddables to existing panels', async () => {
    const incomingEmbeddables = [
      {
        embeddableId: 'panelTwo',
        serializedState: {
          title: 'Panel Two',
        },
        size: {
          height: 1,
          width: 1,
        },
        type: 'testPanelType',
      },
      {
        embeddableId: 'panelThree',
        serializedState: {
          title: 'Panel Three',
        },
        size: {
          height: 1,
          width: 1,
        },
        type: 'anotherPanelType',
      },
    ];
    const layoutManager = initializeLayoutManager(
      viewModeManagerMock,
      [panel1],
      [],
      trackPanelMock
    );

    layoutManager.api.addIncomingEmbeddables(incomingEmbeddables);
    await waitFor(() => expect(Object.keys(layoutManager.api.layout$.value.panels).length).toBe(3));
    const layout = layoutManager.api.layout$.value;
    expect(layout.panels.panelTwo).toEqual({
      grid: {
        h: 1,
        w: 1,
        x: 1,
        y: 0,
      },
      type: 'testPanelType',
    });
    expect(layout.panels.panelThree).toEqual({
      grid: {
        h: 1,
        w: 1,
        x: 2,
        y: 0,
      },
      type: 'anotherPanelType',
    });
    const incomingPanelStatePanelTwo =
      layoutManager.internalApi.getSerializedStateForPanel('panelTwo');
    const incomingPanelStatePanelThree =
      layoutManager.internalApi.getSerializedStateForPanel('panelThree');
    expect(incomingPanelStatePanelTwo).toEqual({
      title: 'Panel Two',
    });
    expect(incomingPanelStatePanelThree).toEqual({
      title: 'Panel Three',
    });
  });

  test('should keep incoming embeddables together after the last section and scroll to them', () => {
    const incomingEmbeddables = ['incomingOne', 'incomingTwo', 'incomingThree'].map(
      (embeddableId) => ({
        embeddableId,
        serializedState: { title: embeddableId },
        size: { height: 10, width: 24 },
        type: 'testPanelType',
      })
    );
    const layoutManager = initializeLayoutManager(
      viewModeManagerMock,
      // two sections, on rows 0 and 1, and no panels outside of them
      [
        { ...section1, grid: { y: 0 } },
        { ...section1, id: 'section2', grid: { y: 1 }, panels: [{ ...panel1, id: 'panelTwo' }] },
      ],
      [],
      trackPanelMock
    );

    layoutManager.api.addIncomingEmbeddables(incomingEmbeddables);

    const { panels } = layoutManager.api.layout$.value;
    // the second line would be drawn after the last section either way; the first line used to
    // land on row 0, between the two sections
    expect(panels.incomingOne.grid).toEqual({ x: 0, y: 2, w: 24, h: 10 });
    expect(panels.incomingTwo.grid).toEqual({ x: 24, y: 2, w: 24, h: 10 });
    expect(panels.incomingThree.grid).toEqual({ x: 0, y: 12, w: 24, h: 10 });
    expect(trackPanelMock.setScrollToPanelId).toHaveBeenCalledWith('incomingOne');
    expect(trackPanelMock.setHighlightPanelId).toHaveBeenCalledWith('incomingOne');
  });

  describe('addIncomingEmbeddables existing and pinned panel updates', () => {
    const pinnedEsqlControl = {
      ...DEFAULT_PINNED_CONTROL_STATE,
      id: 'pinnedEsqlControl',
      type: ESQL_CONTROL,
      config: {
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        variable_name: 'geo_dest',
        variable_type: ESQLVariableType.VALUES,
        selected_options: ['US'],
      },
    } as NonNullable<DashboardState['pinned_panels']>[number];

    test('should update an existing pinned ES|QL control in place when incoming control has the same id', () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        [pinnedEsqlControl],
        trackPanelMock
      );

      layoutManager.api.addIncomingEmbeddables([
        {
          embeddableId: 'pinnedEsqlControl',
          type: ESQL_CONTROL,
          serializedState: {
            ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
            variable_name: 'geo_dest',
            variable_type: ESQLVariableType.VALUES,
            selected_options: ['CN'],
          },
        },
      ]);

      const layout = layoutManager.api.layout$.value;
      expect(Object.keys(layout.panels)).toEqual([PANEL_ONE_ID]);
      expect(layout.panels.pinnedEsqlControl).toBeUndefined();
      expect(layout.pinnedPanels).toEqual({
        pinnedEsqlControl: {
          type: ESQL_CONTROL,
          width: DEFAULT_PINNED_CONTROL_STATE.width,
          grow: DEFAULT_PINNED_CONTROL_STATE.grow,
          order: 0,
        },
      });
      expect(layoutManager.internalApi.getSerializedStateForPanel('pinnedEsqlControl')).toEqual({
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        variable_name: 'geo_dest',
        variable_type: ESQLVariableType.VALUES,
        selected_options: ['CN'],
      });
    });

    test('should scroll to and highlight the new grid panel, not the pinned control it updates', () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        [pinnedEsqlControl],
        trackPanelMock
      );

      layoutManager.api.addIncomingEmbeddables([
        {
          embeddableId: 'pinnedEsqlControl',
          type: ESQL_CONTROL,
          serializedState: {
            ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
            variable_name: 'geo_dest',
            variable_type: ESQLVariableType.VALUES,
            selected_options: ['CN'],
          },
        },
        {
          embeddableId: 'searchPanel',
          type: 'search',
          serializedState: { title: 'Session' },
          size: { width: 1, height: 1 },
        },
      ]);

      const layout = layoutManager.api.layout$.value;
      expect(Object.keys(layout.panels)).toEqual([PANEL_ONE_ID, 'searchPanel']);
      expect(layout.panels.pinnedEsqlControl).toBeUndefined();
      expect(Object.keys(layout.pinnedPanels)).toEqual(['pinnedEsqlControl']);
      expect(layoutManager.internalApi.getSerializedStateForPanel('pinnedEsqlControl')).toEqual({
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        variable_name: 'geo_dest',
        variable_type: ESQLVariableType.VALUES,
        selected_options: ['CN'],
      });
      expect(trackPanelMock.setScrollToPanelId).toHaveBeenCalledWith('searchPanel');
      expect(trackPanelMock.setHighlightPanelId).toHaveBeenCalledWith('searchPanel');
    });

    test('should apply incoming state to a mounted pinned ES|QL control when its id is sent again', async () => {
      const existingState = {
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        variable_name: 'geo_dest',
        variable_type: ESQLVariableType.VALUES,
        selected_options: ['US'],
      };
      const updatedState = {
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        variable_name: 'geo_dest',
        variable_type: ESQLVariableType.VALUES,
        selected_options: ['CN'],
      };
      const latestState$ = new BehaviorSubject(existingState);
      const applySerializedState = jest.fn((nextState) => {
        latestState$.next(nextState);
        return Promise.resolve();
      });
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        [pinnedEsqlControl],
        trackPanelMock
      );
      layoutManager.api.registerChildApi({
        ...panel1Api,
        type: ESQL_CONTROL,
        uuid: 'pinnedEsqlControl',
        latestState$,
        serializeState: () => latestState$.value,
        applySerializedState,
        hasUnsavedChanges$: new BehaviorSubject(false),
      } as DefaultEmbeddableApi);

      layoutManager.api.addIncomingEmbeddables([
        {
          embeddableId: 'pinnedEsqlControl',
          type: ESQL_CONTROL,
          serializedState: updatedState,
        },
      ]);

      expect(layoutManager.internalApi.applyingChildState$.value).toBe(true);
      await waitFor(() => {
        expect(applySerializedState).toHaveBeenCalledWith(updatedState);
        expect(layoutManager.internalApi.applyingChildState$.value).toBe(false);
      });

      const layout = layoutManager.api.layout$.value;
      expect(Object.keys(layout.panels)).toEqual([PANEL_ONE_ID]);
      expect(layout.panels.pinnedEsqlControl).toBeUndefined();
      expect(Object.keys(layout.pinnedPanels)).toEqual(['pinnedEsqlControl']);
      expect(layoutManager.internalApi.getSerializedStateForPanel('pinnedEsqlControl')).toEqual(
        updatedState
      );
      expect(trackPanelMock.setScrollToPanelId).not.toHaveBeenCalled();
      expect(trackPanelMock.setHighlightPanelId).not.toHaveBeenCalled();
    });

    test('should apply incoming state to a mounted grid panel and clear loading even if applySerializedState fails', async () => {
      const applySerializedState = jest.fn(() => {
        throw new Error('Failed to apply state');
      });
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        [],
        trackPanelMock
      );
      layoutManager.api.registerChildApi({
        ...panel1Api,
        applySerializedState,
        hasUnsavedChanges$: new BehaviorSubject(false),
      } as DefaultEmbeddableApi);

      layoutManager.api.addIncomingEmbeddables([
        {
          embeddableId: PANEL_ONE_ID,
          type: panel1.type,
          serializedState: { title: 'Updated Panel One' },
        },
      ]);

      expect(layoutManager.internalApi.applyingChildState$.value).toBe(true);
      await waitFor(() => {
        expect(applySerializedState).toHaveBeenCalledWith({ title: 'Updated Panel One' });
        expect(layoutManager.internalApi.applyingChildState$.value).toBe(false);
      });

      expect(trackPanelMock.setScrollToPanelId).toHaveBeenCalledWith(PANEL_ONE_ID);
      expect(trackPanelMock.setHighlightPanelId).toHaveBeenCalledWith(PANEL_ONE_ID);
    });
  });

  describe('duplicatePanel', () => {
    test('should add duplicated panel to layout', async () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        [],
        trackPanelMock
      );

      layoutManager.api.registerChildApi(panel1Api);

      await layoutManager.api.duplicatePanel('panelOne');

      const layout = layoutManager.api.layout$.value;
      expect(Object.keys(layout.panels).length).toBe(2);
      expect(layout.panels['54321']).toEqual({
        grid: {
          h: 1,
          w: 1,
          x: 1,
          y: 0,
        },
        type: 'testPanelType',
      });
      const duplicatedPanelState = layoutManager.internalApi.getSerializedStateForPanel('54321');
      expect(duplicatedPanelState).toEqual({
        title: 'Panel One (copy)',
      });
    });

    test('should clone by reference embeddable as by value', async () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        [],
        trackPanelMock
      );
      layoutManager.api.registerChildApi({
        ...panel1Api,
        hasLibraryItemWithTitle: jest.fn(),
        canLinkToLibrary: jest.fn(),
        canUnlinkFromLibrary: jest.fn(),
        saveToLibrary: jest.fn(),
        getSerializedStateByReference: jest.fn(),
        getSerializedStateByValue: () => ({
          isByValue: true,
        }),
      } as DefaultEmbeddableApi & HasLibraryTransforms);

      await layoutManager.api.duplicatePanel('panelOne');

      const duplicatedPanelState = layoutManager.internalApi.getSerializedStateForPanel('54321');
      expect(duplicatedPanelState).toEqual({
        isByValue: true,
        title: 'Panel One (copy)',
      });
    });

    test('should give a correct title to the clone of a clone', async () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        [],
        trackPanelMock
      );
      const titleManagerOfClone = initializeTitleManager({ title: 'Panel One (copy)' });
      layoutManager.api.registerChildApi({
        ...panel1Api,
        ...titleManagerOfClone.api,
        serializeState: () => titleManagerOfClone.getLatestState(),
      });

      await layoutManager.api.duplicatePanel('panelOne');

      const duplicatedPanelState = layoutManager.internalApi.getSerializedStateForPanel('54321');
      expect(duplicatedPanelState).toEqual({
        title: 'Panel One (copy 1)',
      });
    });
  });

  describe('canRemovePanels', () => {
    test('allows removing panels when there is no expanded panel', () => {
      const layoutManager = initializeLayoutManager(viewModeManagerMock, [panel1], [], {
        ...trackPanelMock,
        expandedPanelId$: new BehaviorSubject<string | undefined>(undefined),
      });
      expect(layoutManager.api.canRemovePanels()).toBe(true);
    });

    test('does not allow removing panels when there is an expanded panel', () => {
      const layoutManager = initializeLayoutManager(viewModeManagerMock, [panel1], [], {
        ...trackPanelMock,
        expandedPanelId$: new BehaviorSubject<string | undefined>('1'),
      });
      expect(layoutManager.api.canRemovePanels()).toBe(false);
    });
  });

  describe('removePanels', () => {
    const panel2 = { ...panel1, id: 'panelTwo', grid: { w: 1, h: 1, x: 1, y: 0 } };
    const pinnedControl3 = { ...pinnedControls[0], id: 'control3' };

    test('removes grid and pinned panels in a single layout update', () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1, panel2],
        [...pinnedControls, pinnedControl3],
        trackPanelMock
      );
      layoutManager.api.registerChildApi(panel1Api);
      const layoutListener = jest.fn();
      const subscription = layoutManager.api.layout$.subscribe(layoutListener);
      layoutListener.mockClear();

      layoutManager.api.removePanels([PANEL_ONE_ID, 'control1']);

      expect(layoutListener).toHaveBeenCalledTimes(1);
      const { panels, pinnedPanels } = layoutManager.api.layout$.getValue();
      expect(Object.keys(panels)).toEqual(['panelTwo']);
      expect(pinnedPanels).toEqual({
        control2: { ...pick(pinnedControls[1], ['grow', 'width', 'type']), order: 0 },
        control3: { ...pick(pinnedControl3, ['grow', 'width', 'type']), order: 1 },
      });
      expect(layoutManager.api.children$.getValue()[PANEL_ONE_ID]).toBeUndefined();
      expect(reportPanelsRemoved).toHaveBeenCalledWith(['testPanelType', 'options_list_control']);
      subscription.unsubscribe();
    });

    test('clears the state of a panel whose API never registered', () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [{ ...section1, collapsed: true }],
        [],
        trackPanelMock
      );
      expect(layoutManager.internalApi.getSerializedStateForPanel(PANEL_ONE_ID)).toBeDefined();

      layoutManager.api.removePanels([PANEL_ONE_ID]);

      expect(layoutManager.internalApi.getSerializedStateForPanel(PANEL_ONE_ID)).toBeUndefined();
    });

    test('does not update the layout when none of the panels exist', () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        [],
        trackPanelMock
      );
      const layoutListener = jest.fn();
      const subscription = layoutManager.api.layout$.subscribe(layoutListener);
      layoutListener.mockClear();

      layoutManager.api.removePanels(['unknownPanel']);

      expect(layoutListener).not.toHaveBeenCalled();
      expect(reportPanelsRemoved).not.toHaveBeenCalled();
      subscription.unsubscribe();
    });

    test('removePanel removes a single pinned panel', () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        pinnedControls,
        trackPanelMock
      );

      layoutManager.api.removePanel('control1');

      expect(layoutManager.api.layout$.getValue().pinnedPanels).toEqual({
        control2: { ...pick(pinnedControls[1], ['grow', 'width', 'type']), order: 0 },
      });
      expect(Object.keys(layoutManager.api.layout$.getValue().panels)).toEqual([PANEL_ONE_ID]);
      expect(reportPanelsRemoved).toHaveBeenCalledWith(['options_list_control']);
    });

    test('does not report a removal when replacing a panel', async () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        [],
        trackPanelMock
      );

      const replacePromise = layoutManager.api.replacePanel(PANEL_ONE_ID, {
        panelType: 'replacementPanelType',
        serializedState: {},
      });
      await waitFor(() => {
        expect(layoutManager.api.layout$.value.panels['54321']).toBeDefined();
      });
      layoutManager.api.registerChildApi({ uuid: '54321' } as DefaultEmbeddableApi);
      await replacePromise;

      expect(reportPanelsRemoved).not.toHaveBeenCalled();
    });
  });

  describe('replacePanel', () => {
    test('replaces a pinned panel in place', async () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        pinnedControls,
        trackPanelMock
      );

      const replacePromise = layoutManager.api.replacePanel('control1', {
        panelType: 'range_slider_control',
        serializedState: {},
      });
      await waitFor(() => {
        expect(layoutManager.api.layout$.value.pinnedPanels['54321']).toBeDefined();
      });
      layoutManager.api.registerChildApi({ uuid: '54321' } as DefaultEmbeddableApi);
      await replacePromise;

      const { pinnedPanels } = layoutManager.api.layout$.value;
      expect(pinnedPanels.control1).toBeUndefined();
      expect(pinnedPanels['54321']).toEqual({
        ...pick(pinnedControls[0], ['grow', 'width']),
        type: 'range_slider_control',
        order: 0,
      });
      expect(pinnedPanels.control2.order).toBe(1);
    });
  });

  describe('groupPanelsInSection', () => {
    const panel2 = { ...panel1, id: 'panelTwo', grid: { w: 1, h: 1, x: 1, y: 0 } };

    test('moves the panels into a new section at the bottom in a single layout update', () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel2, section1],
        pinnedControls,
        trackPanelMock
      );
      const layoutListener = jest.fn();
      const subscription = layoutManager.api.layout$.subscribe(layoutListener);
      layoutListener.mockClear();

      layoutManager.api.groupPanelsInSection(['panelTwo', 'control1']);

      expect(layoutListener).toHaveBeenCalledTimes(1);
      const { panels, sections } = layoutManager.api.layout$.getValue();
      expect(sections['54321']).toBeDefined();
      expect(panels.panelTwo.grid.sectionId).toBe('54321');
      expect(trackPanelMock.scrollToBottom$.next).toHaveBeenCalledTimes(1);
      subscription.unsubscribe();
    });

    test('does not update the layout when none of the panels are grid panels', () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        pinnedControls,
        trackPanelMock
      );
      const layoutListener = jest.fn();
      const subscription = layoutManager.api.layout$.subscribe(layoutListener);
      layoutListener.mockClear();

      layoutManager.api.groupPanelsInSection(['control1', 'unknownPanel']);

      expect(layoutListener).not.toHaveBeenCalled();
      expect(trackPanelMock.scrollToBottom$.next).not.toHaveBeenCalled();
      subscription.unsubscribe();
    });
  });

  describe('getChildApi', () => {
    test('should return api when api is available', (done) => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        [],
        trackPanelMock
      );

      layoutManager.api.getChildApi(PANEL_ONE_ID).then((api) => {
        expect(api).toBe(panel1Api);
        done();
      });

      layoutManager.api.registerChildApi(panel1Api);
    });

    test('should return api from panel in open section when api is available', (done) => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [
          {
            ...section1,
            collapsed: false,
          },
        ],
        [],
        trackPanelMock
      );

      layoutManager.api.getChildApi(PANEL_ONE_ID).then((api) => {
        expect(api).toBe(panel1Api);
        done();
      });

      layoutManager.api.registerChildApi(panel1Api);
    });

    test('should return undefined from panel in closed section', (done) => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [
          {
            ...section1,
            collapsed: true,
          },
        ],
        [],
        trackPanelMock
      );

      layoutManager.api.getChildApi(PANEL_ONE_ID).then((api) => {
        expect(api).toBeUndefined();
        done();
      });

      // do not call layoutManager.internalApi.registerChildApi
      // because api will never become available
    });
  });

  describe('pinned panels', () => {
    test('can pin panel', () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [
          panel1,
          {
            id: 'control3',
            type: 'options_list_control',
            config: {},
            grid: { x: 0, y: 2, h: 1, w: 1 },
          },
        ],
        pinnedControls,
        {
          ...trackPanelMock,
          expandedPanelId$: new BehaviorSubject<string | undefined>(undefined),
        }
      );

      layoutManager.api.pinPanel('control3');
      expect(layoutManager.api.layout$.getValue().pinnedPanels).toEqual({
        ['control1']: {
          ...pick(pinnedControls[0], ['grow', 'width', 'type']),
          order: 0,
        },
        ['control2']: {
          ...pick(pinnedControls[1], ['grow', 'width', 'type']),
          order: 1,
        },
        ['control3']: {
          ...DEFAULT_PINNED_CONTROL_STATE,
          type: 'options_list_control',
          order: 2,
        },
      });
      expect(layoutManager.api.layout$.getValue().panels).toEqual({
        [panel1.id]: pick(panel1, ['grid', 'type']),
        // control3 gets removed as a panel
      });
    });

    test('can unpin panel', () => {
      const layoutManager = initializeLayoutManager(viewModeManagerMock, [panel1], pinnedControls, {
        ...trackPanelMock,
        expandedPanelId$: new BehaviorSubject<string | undefined>(undefined),
      });
      expect(layoutManager.api.layout$.getValue().pinnedPanels).toEqual({
        ['control1']: {
          ...pick(pinnedControls[0], ['grow', 'width', 'type']),
          order: 0,
        },
        ['control2']: {
          ...pick(pinnedControls[1], ['grow', 'width', 'type']),
          order: 1,
        },
      });

      layoutManager.api.unpinPanel('control1');
      expect(layoutManager.api.layout$.getValue().pinnedPanels).toEqual({
        ['control2']: {
          ...pick(pinnedControls[1], ['grow', 'width', 'type']),
          order: 0, // adjusted order
        },
      });
      expect(layoutManager.api.layout$.getValue().panels).toEqual({
        [panel1.id]: {
          type: 'testPanelType',
          grid: { ...panel1.grid, y: 2 }, // push panel 1 down,
        },
        ['control1']: {
          type: 'options_list_control',
          grid: { x: 0, y: 0, w: 12, h: 2 },
        },
      });
    });

    test('determines when a panel is pinned', () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [
          panel1,
          {
            ...pinnedControls[1],
            id: 'control2',
            grid: { x: 0, y: 0, w: 12, h: 12 },
            config: { title: 'Control' },
          },
        ],
        [pinnedControls[0]],
        {
          ...trackPanelMock,
          expandedPanelId$: new BehaviorSubject<string | undefined>(undefined),
        }
      );
      expect(layoutManager.api.panelIsPinned('control1')).toBe(true);
      expect(layoutManager.api.panelIsPinned('control2')).toBe(false);
    });
  });

  describe('childApisPending$', () => {
    test('all children load when no sections', async () => {
      const loadingStates: boolean[] = [];
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        pinnedControls,
        trackPanelMock
      );
      layoutManager.internalApi.childApisPending$.subscribe((loading) => {
        loadingStates.push(loading);
      });

      // delay registering children to mock loading
      await new Promise((resolve) => setTimeout(resolve, 10));
      layoutManager.api.registerChildApi(panel1Api);
      layoutManager.api.registerChildApi({
        uuid: pinnedControls[0].id,
      } as DefaultEmbeddableApi);
      await new Promise((resolve) => setTimeout(resolve, 5));
      layoutManager.api.registerChildApi({
        uuid: pinnedControls[1].id,
      } as DefaultEmbeddableApi);

      expect(loadingStates.filter((loading) => !loading).length).toEqual(1); // loading done is only triggered once
      expect(loadingStates.at(-1)).toEqual(false); // last element is signaling loading is done
    });

    test('all children load when in non-collapsed sections', async () => {
      const loadingStates: boolean[] = [];
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [section1],
        pinnedControls,
        trackPanelMock
      );
      layoutManager.internalApi.childApisPending$.subscribe((loading) => {
        loadingStates.push(loading);
      });

      // delay registering children to mock loading
      await new Promise((resolve) => setTimeout(resolve, 10));
      layoutManager.api.registerChildApi({
        uuid: pinnedControls[1].id,
      } as DefaultEmbeddableApi);
      await new Promise((resolve) => setTimeout(resolve, 5));
      layoutManager.api.registerChildApi({
        uuid: pinnedControls[0].id,
      } as DefaultEmbeddableApi);
      layoutManager.api.registerChildApi(panel1Api);

      expect(loadingStates.filter((loading) => !loading).length).toEqual(1);
      expect(loadingStates.at(-1)).toEqual(false);
    });

    test('ignores children in collapsed sections until the section is expanded', async () => {
      const loadingStates: boolean[] = [];
      const panel2 = { id: 'panel2', config: {}, grid: { w: 1, h: 1, x: 0, y: 0 }, type: 'type' };
      const { layout } = deserializeLayout([panel2, section1], pinnedControls);
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel2, { ...section1, collapsed: true }],
        pinnedControls,
        trackPanelMock
      );
      layoutManager.internalApi.childApisPending$.subscribe((loading) => {
        loadingStates.push(loading);
      });

      // waits until all children APIs are registered to trigger done loading
      expect(loadingStates.at(-1)).toEqual(true);
      layoutManager.api.registerChildApi({
        uuid: pinnedControls[1].id,
      } as DefaultEmbeddableApi);
      expect(loadingStates.at(-1)).toEqual(true);
      layoutManager.api.registerChildApi({
        uuid: pinnedControls[0].id,
      } as DefaultEmbeddableApi);
      expect(loadingStates.at(-1)).toEqual(true);
      layoutManager.api.registerChildApi({
        uuid: 'panel2',
      } as DefaultEmbeddableApi);
      expect(loadingStates.at(-1)).toEqual(false);

      // expand section **after** children APIs are already registered causes loading
      layoutManager.api.layout$.next({
        ...layout,
        sections: { section1: { ...layout.sections.section1, collapsed: false } },
      });
      expect(loadingStates.at(-1)).toEqual(true);

      // once the new API is ready, loading is false again
      layoutManager.api.registerChildApi(panel1Api);
      expect(loadingStates.filter((loading) => !loading).length).toEqual(2);
      expect(loadingStates.at(-1)).toEqual(false);
    });

    describe('awaiting required filters', () => {
      test('does not wait for grid panels while the grid is replaced by the awaiting screen', () => {
        const awaitingRequiredFilters$ = new BehaviorSubject<boolean>(true);
        const loadingStates: boolean[] = [];
        const layoutManager = initializeLayoutManager(
          viewModeManagerMock,
          [panel1],
          pinnedControls,
          trackPanelMock,
          awaitingRequiredFilters$
        );
        layoutManager.internalApi.childApisPending$.subscribe((loading) => {
          loadingStates.push(loading);
        });
        expect(loadingStates.at(-1)).toBe(true);

        // only the pinned controls are rendered, so only they are needed
        layoutManager.api.registerChildApi({ uuid: pinnedControls[0].id } as DefaultEmbeddableApi);
        layoutManager.api.registerChildApi({ uuid: pinnedControls[1].id } as DefaultEmbeddableApi);
        expect(loadingStates.at(-1)).toBe(false);
      });

      test('waits for grid panels once the awaiting screen goes away', () => {
        const awaitingRequiredFilters$ = new BehaviorSubject<boolean>(true);
        const loadingStates: boolean[] = [];
        const layoutManager = initializeLayoutManager(
          viewModeManagerMock,
          [panel1],
          pinnedControls,
          trackPanelMock,
          awaitingRequiredFilters$
        );
        layoutManager.internalApi.childApisPending$.subscribe((loading) => {
          loadingStates.push(loading);
        });
        layoutManager.api.registerChildApi({ uuid: pinnedControls[0].id } as DefaultEmbeddableApi);
        layoutManager.api.registerChildApi({ uuid: pinnedControls[1].id } as DefaultEmbeddableApi);
        expect(loadingStates.at(-1)).toBe(false);

        // the grid mounts, but its panel API is not available yet
        awaitingRequiredFilters$.next(false);
        expect(loadingStates.at(-1)).toBe(true);

        layoutManager.api.registerChildApi(panel1Api);
        expect(loadingStates.at(-1)).toBe(false);
      });

      test('still waits for pinned controls while awaiting required filters', () => {
        const loadingStates: boolean[] = [];
        const layoutManager = initializeLayoutManager(
          viewModeManagerMock,
          [panel1],
          pinnedControls,
          trackPanelMock,
          new BehaviorSubject<boolean>(true)
        );
        layoutManager.internalApi.childApisPending$.subscribe((loading) => {
          loadingStates.push(loading);
        });
        layoutManager.api.registerChildApi({ uuid: pinnedControls[0].id } as DefaultEmbeddableApi);
        expect(loadingStates.at(-1)).toBe(true);
      });

      test('visibleChildren$ only includes pinned panels while awaiting required filters', () => {
        const awaitingRequiredFilters$ = new BehaviorSubject<boolean>(true);
        const layoutManager = initializeLayoutManager(
          viewModeManagerMock,
          [panel1],
          pinnedControls,
          trackPanelMock,
          awaitingRequiredFilters$
        );
        const visible: string[][] = [];
        layoutManager.internalApi.visibleChildren$.subscribe((ids) => visible.push(ids));
        expect(visible.at(-1)).toEqual([pinnedControls[0].id, pinnedControls[1].id]);

        awaitingRequiredFilters$.next(false);
        expect(visible.at(-1)).toEqual([pinnedControls[0].id, pinnedControls[1].id, PANEL_ONE_ID]);
      });
    });

    test('toggling a collapsible section does not trigger loading when children APIs are available', async () => {
      const loadingStates: boolean[] = [];
      const panel2 = { id: 'panel2', config: {}, grid: { w: 1, h: 1, x: 0, y: 0 }, type: 'type' };
      const { layout } = deserializeLayout([panel2, section1], []);
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel2, section1],
        [],
        trackPanelMock
      );

      layoutManager.internalApi.childApisPending$.subscribe((loading) => {
        loadingStates.push(loading);
      });
      layoutManager.api.registerChildApi(panel1Api);
      layoutManager.api.registerChildApi({
        uuid: 'panel2',
      } as DefaultEmbeddableApi);

      // collapse section **after** children APIs are already registered
      layoutManager.api.layout$.next({
        ...layout,
        sections: { section1: { ...layout.sections.section1, collapsed: true } },
      });

      // last two loading states should be `false` - collapsing section doesn't trigger loading
      expect(loadingStates.filter((loading) => !loading).length).toEqual(2);
      expect(loadingStates.at(-1)).toEqual(false);
      expect(loadingStates.at(-2)).toEqual(false);

      // re-opening the collapsed section should also not trigger loading, since the children API are available
      layoutManager.api.layout$.next({
        ...layout,
        sections: { section1: { ...layout.sections.section1, collapsed: false } },
      });
      expect(loadingStates.filter((loading) => !loading).length).toEqual(3);
      expect(loadingStates.at(-3)).toEqual(false);
    });
  });

  describe('panelsSettling$', () => {
    const incomingEmbeddables = [
      { embeddableId: 'panelTwo', serializedState: {}, type: 'testPanelType' },
      { embeddableId: 'panelThree', serializedState: {}, type: 'testPanelType' },
    ];

    const getSettlingStates = (layoutManager: ReturnType<typeof initializeLayoutManager>) => {
      const settlingStates: boolean[] = [];
      layoutManager.internalApi.panelsSettling$.subscribe((settling) => {
        settlingStates.push(settling);
      });
      return settlingStates;
    };

    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    const serializableApi = (
      uuid: string,
      latestState$: Subject<object>,
      dataLoading$?: BehaviorSubject<boolean | undefined>
    ) =>
      ({
        uuid,
        latestState$,
        anyStateChange$: new Subject<void>(),
        serializeState: () => ({}),
        applySerializedState: jest.fn(),
        ...(dataLoading$ ? { dataLoading$ } : {}),
      }) as unknown as DefaultEmbeddableApi;

    test('is settling until the added panels have published state and finished loading', () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        [],
        trackPanelMock
      );
      const settlingStates = getSettlingStates(layoutManager);
      expect(settlingStates.at(-1)).toBe(false);

      layoutManager.api.addIncomingEmbeddables(incomingEmbeddables);
      expect(settlingStates.at(-1)).toBe(true);

      const panelTwoDataLoading$ = new BehaviorSubject<boolean | undefined>(true);
      const panelTwoState$ = new Subject<object>();
      const panelThreeState$ = new Subject<object>();
      layoutManager.api.registerChildApi(
        serializableApi('panelTwo', panelTwoState$, panelTwoDataLoading$)
      );
      layoutManager.api.registerChildApi(serializableApi('panelThree', panelThreeState$));
      jest.advanceTimersByTime(1000);
      expect(settlingStates.at(-1)).toBe(true);

      panelThreeState$.next({ title: 'panelThree' });
      expect(settlingStates.at(-1)).toBe(true);

      panelTwoDataLoading$.next(false);
      jest.advanceTimersByTime(1000);
      expect(settlingStates.at(-1)).toBe(true);

      panelTwoState$.next({ title: 'panelTwo' });
      expect(settlingStates.at(-1)).toBe(false);
    });

    test('stops settling when an added panel is removed before it registers', () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        [],
        trackPanelMock
      );
      const settlingStates = getSettlingStates(layoutManager);

      layoutManager.api.addIncomingEmbeddables(incomingEmbeddables);
      layoutManager.api.registerChildApi({ uuid: 'panelThree' } as DefaultEmbeddableApi);
      layoutManager.api.removePanel('panelTwo');
      expect(settlingStates.at(-1)).toBe(false);
    });

    test('does not wait for added panels while the grid is replaced by the awaiting screen', () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        [],
        trackPanelMock,
        new BehaviorSubject<boolean>(true)
      );
      const settlingStates = getSettlingStates(layoutManager);

      layoutManager.api.addIncomingEmbeddables(incomingEmbeddables);
      expect(settlingStates.at(-1)).toBe(false);
    });

    test("undoes an import, including each panel's published state, as one step", async () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel1],
        [],
        trackPanelMock
      );
      const latestChangeBySource = {};
      const getState = jest.fn(() => ({
        ...getSampleDashboardState(),
        ...layoutManager.internalApi.serializeLayout(),
        latestChangeBySource,
      }));
      const setState = jest.fn(async () => {});
      const initialState$ = new Subject<ReturnType<typeof getState>>();
      const history = initializeHistoryManager({
        anyStateChange$: layoutManager.internalApi.anyStateChange$,
        hasOverlays$: new BehaviorSubject(false),
        getState,
        setState,
        dataLoading$: layoutManager.internalApi.panelsSettling$,
        initialState$,
      });
      initialState$.next(getState());
      getState.mockClear();

      layoutManager.api.addIncomingEmbeddables([
        {
          embeddableId: 'panelTwo',
          serializedState: { title: 'incoming two' },
          type: 'testPanelType',
        },
        {
          embeddableId: 'panelThree',
          serializedState: { title: 'incoming three' },
          type: 'testPanelType',
        },
      ]);
      jest.runOnlyPendingTimers();

      const panelTwoDataLoading$ = new BehaviorSubject<boolean | undefined>(true);
      const panelTwoState$ = new Subject<object>();
      const panelThreeState$ = new Subject<object>();
      layoutManager.api.registerChildApi(
        serializableApi('panelTwo', panelTwoState$, panelTwoDataLoading$)
      );
      layoutManager.api.registerChildApi(serializableApi('panelThree', panelThreeState$));
      panelTwoState$.next({ title: 'loaded two' });
      panelThreeState$.next({ title: 'loaded three' });
      jest.runOnlyPendingTimers();
      expect(getState).not.toHaveBeenCalled();

      panelTwoDataLoading$.next(false);
      jest.advanceTimersByTime(300);
      jest.runOnlyPendingTimers();
      expect(getState).toHaveBeenCalled();
      const snapshot = getState.mock.results.at(-1)?.value;
      expect(snapshot?.panels).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'panelTwo', config: { title: 'loaded two' } }),
          expect.objectContaining({ id: 'panelThree', config: { title: 'loaded three' } }),
        ])
      );

      await history.internalApi.undo();
      expect(setState).toHaveBeenCalledTimes(1);
      expect(setState).toHaveBeenCalledWith(
        expect.objectContaining({ panels: [expect.objectContaining({ id: PANEL_ONE_ID })] })
      );
      expect(history.internalApi.canUndo$.getValue()).toBe(false);

      history.cleanup();
      layoutManager.cleanup();
    });
  });

  describe('visibleChildren$', () => {
    const panel2 = { id: 'panel2', config: {}, grid: { w: 1, h: 1, x: 0, y: 0 }, type: 'type' };

    test('visibleChildren$ excludes panels in collapsed sections', () => {
      const layoutManager = initializeLayoutManager(
        viewModeManagerMock,
        [panel2, { ...section1, collapsed: true }],
        pinnedControls,
        trackPanelMock
      );
      const visible: string[][] = [];
      layoutManager.internalApi.visibleChildren$.subscribe((ids) => visible.push(ids));
      expect(visible.at(-1)).toEqual([pinnedControls[0].id, pinnedControls[1].id, 'panel2']);
    });
  });
});

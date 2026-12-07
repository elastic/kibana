/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { BehaviorSubject, firstValueFrom, of } from 'rxjs';

import { EuiThemeProvider } from '@elastic/eui';
import { DEFAULT_TIME_SLIDER_STATE } from '@kbn/controls-constants';
import { timeSliderControlSchema, type TimeSliderControlState } from '@kbn/controls-schemas';
import dateMath from '@kbn/datemath';
import type { TimeRange } from '@kbn/es-query';
import { fireEvent, render as rtlRender } from '@testing-library/react';

import { dataService } from '../../services/kibana_services';
import { getMockedFinalizeApi } from '../mocks/control_mocks';
import { getTimesliderControlFactory } from './get_timeslider_control_factory';
import type { TimeSliderControlApi } from './types';

const render = (ui: React.ReactElement) => {
  return rtlRender(ui, { wrapper: EuiThemeProvider });
};

describe('TimeSliderControlApi', () => {
  const uuid = 'myControl1';

  const dashboardApi = {
    timeRange$: new BehaviorSubject<TimeRange | undefined>(undefined),
    lastSavedStateForChild$: jest.fn(),
    getLastSavedStateForChild: jest.fn(),
  };
  const factory = getTimesliderControlFactory();
  const finalizeApi = getMockedFinalizeApi<TimeSliderControlState, TimeSliderControlApi>(
    uuid,
    factory,
    dashboardApi
  );

  dataService.query.timefilter.timefilter.calculateBounds = (timeRange: TimeRange) => {
    const now = new Date();
    return {
      min: dateMath.parse(timeRange.from, { forceNow: now }),
      max: dateMath.parse(timeRange.to, { roundUp: true, forceNow: now }),
    };
  };

  beforeEach(() => {
    dashboardApi.timeRange$.next({
      from: '2024-06-09T00:00:00.000Z',
      to: '2024-06-10T00:00:00.000Z',
    });
  });

  test('Should set timeslice to the entire range when provided the default state', async () => {
    const { api } = await factory.buildEmbeddable({
      initializeDrilldownsManager: jest.fn(),
      initialState: DEFAULT_TIME_SLIDER_STATE,
      finalizeApi,
      uuid,
      parentApi: dashboardApi,
    });
    expect(api.appliedTimeslice$.value).toBeDefined();
    expect(new Date(api.appliedTimeslice$.value![0]).toISOString()).toEqual(
      '2024-06-09T00:00:00.000Z'
    );
    expect(new Date(api.appliedTimeslice$.value![1]).toISOString()).toEqual(
      '2024-06-10T00:00:00.000Z'
    );
  });

  test('Should set timeslice to values within time range when state provides percentage of timeRange', async () => {
    const { api } = await factory.buildEmbeddable({
      initializeDrilldownsManager: jest.fn(),
      initialState: {
        ...DEFAULT_TIME_SLIDER_STATE,
        start_percentage_of_time_range: 0.25,
        end_percentage_of_time_range: 0.5,
      },
      finalizeApi,
      uuid,
      parentApi: dashboardApi,
    });

    expect(api.appliedTimeslice$.value).toBeDefined();
    expect(new Date(api.appliedTimeslice$.value![0]).toISOString()).toEqual(
      '2024-06-09T06:00:00.000Z'
    );
    expect(new Date(api.appliedTimeslice$.value![1]).toISOString()).toEqual(
      '2024-06-09T12:00:00.000Z'
    );
  });

  test('Should update timeslice when time range changes', async () => {
    const { api } = await factory.buildEmbeddable({
      initializeDrilldownsManager: jest.fn(),
      initialState: {
        ...DEFAULT_TIME_SLIDER_STATE,
        start_percentage_of_time_range: 0.25,
        end_percentage_of_time_range: 0.5,
      },
      finalizeApi,
      uuid,
      parentApi: dashboardApi,
    });

    // change time range to single hour
    dashboardApi.timeRange$.next({
      from: '2024-06-08T00:00:00.000Z',
      to: '2024-06-08T01:00:00.000Z',
    });

    await new Promise((resolve) => setTimeout(resolve, 0));

    // update time slice to same percentage in new hour interval
    expect(new Date(api.appliedTimeslice$.value![0]).toISOString()).toEqual(
      '2024-06-08T00:15:00.000Z'
    );
    expect(new Date(api.appliedTimeslice$.value![1]).toISOString()).toEqual(
      '2024-06-08T00:30:00.000Z'
    );
  });

  test('Clicking previous button should advance timeslice backward', async () => {
    const { api } = await factory.buildEmbeddable({
      initializeDrilldownsManager: jest.fn(),
      initialState: {
        ...DEFAULT_TIME_SLIDER_STATE,
        start_percentage_of_time_range: 0.25,
        end_percentage_of_time_range: 0.5,
      },
      finalizeApi,
      uuid,
      parentApi: dashboardApi,
    });
    if (!api.CustomPrependComponent) {
      throw new Error('API does not return CustomPrependComponent');
    }
    const { findByTestId } = render(<api.CustomPrependComponent />);
    fireEvent.click(await findByTestId('timeSlider-previousTimeWindow'));

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(new Date(api.appliedTimeslice$.value![0]).toISOString()).toEqual(
      '2024-06-09T00:00:00.000Z'
    );
    expect(new Date(api.appliedTimeslice$.value![1]).toISOString()).toEqual(
      '2024-06-09T06:00:00.000Z'
    );
  });

  test('Clicking previous button should wrap when time range start is reached', async () => {
    const { api } = await factory.buildEmbeddable({
      initializeDrilldownsManager: jest.fn(),
      initialState: {
        ...DEFAULT_TIME_SLIDER_STATE,
        start_percentage_of_time_range: 0.25,
        end_percentage_of_time_range: 0.5,
      },
      finalizeApi,
      uuid,
      parentApi: dashboardApi,
    });
    if (!api.CustomPrependComponent) {
      throw new Error('API does not return CustomPrependComponent');
    }
    const { findByTestId } = render(<api.CustomPrependComponent />);
    fireEvent.click(await findByTestId('timeSlider-previousTimeWindow'));
    fireEvent.click(await findByTestId('timeSlider-previousTimeWindow'));

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(new Date(api.appliedTimeslice$.value![0]).toISOString()).toEqual(
      '2024-06-09T18:00:00.000Z'
    );
    expect(new Date(api.appliedTimeslice$.value![1]).toISOString()).toEqual(
      '2024-06-10T00:00:00.000Z'
    );
  });

  test('Clicking next button should advance timeslice forward', async () => {
    const { api } = await factory.buildEmbeddable({
      initializeDrilldownsManager: jest.fn(),
      initialState: {
        ...DEFAULT_TIME_SLIDER_STATE,
        start_percentage_of_time_range: 0.25,
        end_percentage_of_time_range: 0.5,
      },
      finalizeApi,
      uuid,
      parentApi: dashboardApi,
    });
    if (!api.CustomPrependComponent) {
      throw new Error('API does not return CustomPrependComponent');
    }
    const { findByTestId } = render(<api.CustomPrependComponent />);
    fireEvent.click(await findByTestId('timeSlider-nextTimeWindow'));

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(new Date(api.appliedTimeslice$.value![0]).toISOString()).toEqual(
      '2024-06-09T12:00:00.000Z'
    );
    expect(new Date(api.appliedTimeslice$.value![1]).toISOString()).toEqual(
      '2024-06-09T18:00:00.000Z'
    );
  });

  test('Clicking next button should wrap when time range end is reached', async () => {
    const { api } = await factory.buildEmbeddable({
      initializeDrilldownsManager: jest.fn(),
      initialState: {
        ...DEFAULT_TIME_SLIDER_STATE,
        start_percentage_of_time_range: 0.25,
        end_percentage_of_time_range: 0.5,
      },
      finalizeApi,
      uuid,
      parentApi: dashboardApi,
    });
    if (!api.CustomPrependComponent) {
      throw new Error('API does not return CustomPrependComponent');
    }
    const { findByTestId } = render(<api.CustomPrependComponent />);
    fireEvent.click(await findByTestId('timeSlider-nextTimeWindow'));
    fireEvent.click(await findByTestId('timeSlider-nextTimeWindow'));
    fireEvent.click(await findByTestId('timeSlider-nextTimeWindow'));

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(new Date(api.appliedTimeslice$.value![0]).toISOString()).toEqual(
      '2024-06-09T00:00:00.000Z'
    );
    expect(new Date(api.appliedTimeslice$.value![1]).toISOString()).toEqual(
      '2024-06-09T06:00:00.000Z'
    );
  });

  test('Resetting state should reset timeslice', async () => {
    const controlState = {
      ...DEFAULT_TIME_SLIDER_STATE,
      start_percentage_of_time_range: 0.25,
      end_percentage_of_time_range: 0.5,
    };
    dashboardApi.getLastSavedStateForChild.mockReturnValueOnce(controlState);
    const { api } = await factory.buildEmbeddable({
      initializeDrilldownsManager: jest.fn(),
      initialState: controlState,
      finalizeApi,
      uuid,
      parentApi: dashboardApi,
    });
    if (!api.CustomPrependComponent) {
      throw new Error('API does not return CustomPrependComponent');
    }

    // advance time by clicking next
    const { findByTestId } = render(<api.CustomPrependComponent />);
    fireEvent.click(await findByTestId('timeSlider-nextTimeWindow'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    // ensure time advanced
    expect(new Date(api.appliedTimeslice$.value![0]).toISOString()).toEqual(
      '2024-06-09T12:00:00.000Z'
    );
    expect(new Date(api.appliedTimeslice$.value![1]).toISOString()).toEqual(
      '2024-06-09T18:00:00.000Z'
    );
    await api.applySerializedState(controlState);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(new Date(api.appliedTimeslice$.value![0]).toISOString()).toEqual(
      '2024-06-09T06:00:00.000Z'
    );
    expect(new Date(api.appliedTimeslice$.value![1]).toISOString()).toEqual(
      '2024-06-09T12:00:00.000Z'
    );
  });

  describe('unsaved changes', () => {
    test('should have unsaved changes when there are changes', async () => {
      const lastSavedState = timeSliderControlSchema.parse({});
      const initialState = {
        ...lastSavedState,
        is_anchored: true,
      };
      const embeddable = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState,
        finalizeApi,
        uuid,
        parentApi: {
          lastSavedStateForChild$: () => of(lastSavedState),
          getLastSavedStateForChild: lastSavedState,
        },
      });
      const hasUnsavedChanges = await firstValueFrom(embeddable.api.hasUnsavedChanges$);
      expect(hasUnsavedChanges).toBe(true);
    });

    test('should not have unsaved changes when there are no changes', async () => {
      const initialState = timeSliderControlSchema.parse({});
      const embeddable = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState,
        finalizeApi,
        uuid,
        parentApi: {
          lastSavedStateForChild$: () => of(initialState),
          getLastSavedStateForChild: initialState,
        },
      });
      const hasUnsavedChanges = await firstValueFrom(embeddable.api.hasUnsavedChanges$);
      expect(hasUnsavedChanges).toBe(false);
    });

    test('should have unsaved changes once the time slice moves, until it is reset', async () => {
      const lastSavedState = timeSliderControlSchema.parse({
        start_percentage_of_time_range: 0.25,
        end_percentage_of_time_range: 0.5,
      });
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: lastSavedState,
        finalizeApi,
        uuid,
        parentApi: {
          ...dashboardApi,
          lastSavedStateForChild$: () => of(lastSavedState),
          getLastSavedStateForChild: () => lastSavedState,
        },
      });
      if (!api.CustomPrependComponent) {
        throw new Error('API does not return CustomPrependComponent');
      }
      expect(await firstValueFrom(api.hasUnsavedChanges$)).toBe(false);

      const { findByTestId } = render(<api.CustomPrependComponent />);
      fireEvent.click(await findByTestId('timeSlider-nextTimeWindow'));
      expect(await firstValueFrom(api.hasUnsavedChanges$)).toBe(true);

      await api.applySerializedState(lastSavedState);
      expect(await firstValueFrom(api.hasUnsavedChanges$)).toBe(false);
    });
  });

  describe('anyStateChange$', () => {
    let embeddableApi: TimeSliderControlApi;
    beforeEach((done) => {
      factory
        .buildEmbeddable({
          initializeDrilldownsManager: jest.fn(),
          initialState: timeSliderControlSchema.parse({
            start_percentage_of_time_range: 0.15,
            end_percentage_of_time_range: 0.25,
          }),
          finalizeApi,
          uuid,
          parentApi: {},
        })
        .then(({ api }) => {
          embeddableApi = api;
          done();
        })
        .catch(done);
    });

    test('should not emit on subscribe and emit when any state changes', (done) => {
      let emitCount = 0;
      embeddableApi.anyStateChange$.subscribe(() => {
        emitCount++;
        // clearSelections updates start and stop. Only validate on first emit
        if (emitCount > 1) return;
        try {
          const { start_percentage_of_time_range } = embeddableApi.serializeState();
          expect(start_percentage_of_time_range).toBe(0);
        } catch (error) {
          // start_percentage_of_time_range assertion fails when
          // anyStateChange$ emits on subscribe
          done(error);
          return;
        }
        done();
      });
      embeddableApi.clearSelections();
    });
  });
});

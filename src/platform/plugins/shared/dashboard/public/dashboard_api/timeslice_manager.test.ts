/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, Subject } from 'rxjs';

import type { TimeSlice } from '@kbn/controls-schemas';
import type { DefaultEmbeddableApi } from '@kbn/embeddable-plugin/public';

import type { initializeSettingsManager } from './settings_manager';
import { initializeTimesliceManager } from './timeslice_manager';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const fullRange: TimeSlice = [0, 1000];
const firstSlice: TimeSlice = [0, 100];
const secondSlice: TimeSlice = [100, 200];

const buildSetup = ({
  autoApplyFilters,
  initialTimeslice = fullRange,
}: {
  autoApplyFilters: boolean;
  initialTimeslice?: TimeSlice | undefined;
}) => {
  const children$ = new BehaviorSubject<{ [uuid: string]: DefaultEmbeddableApi }>({});
  const autoApplyFilters$ = new BehaviorSubject<boolean>(autoApplyFilters);
  const settingsManager = {
    api: { settings: { autoApplyFilters$ } },
  } as unknown as ReturnType<typeof initializeSettingsManager>;
  const forcePublish$ = new Subject<void>();
  const timesliceManager = initializeTimesliceManager(children$, settingsManager, forcePublish$);

  // like the real time slider, the control registers after the dashboard API is built
  const appliedTimeslice$ = new BehaviorSubject<TimeSlice | undefined>(initialTimeslice);
  const mountTimeSlider = () =>
    children$.next({
      panel: { uuid: 'panel' } as unknown as DefaultEmbeddableApi,
      timeSlider: { uuid: 'timeSlider', appliedTimeslice$ } as unknown as DefaultEmbeddableApi,
    });

  return {
    ...timesliceManager.api,
    cleanup: timesliceManager.cleanup,
    appliedTimeslice$,
    autoApplyFilters$,
    children$,
    forcePublish$,
    mountTimeSlider,
  };
};

describe('timeslice manager', () => {
  test('has no time slice when there is no time slider', () => {
    const { children$, timeslice$, unpublishedTimeslice$ } = buildSetup({ autoApplyFilters: true });
    children$.next({ panel: { uuid: 'panel' } as unknown as DefaultEmbeddableApi });

    expect(unpublishedTimeslice$.value).toBeUndefined();
    expect(timeslice$.value).toBeUndefined();
  });

  describe('with auto-apply on', () => {
    test('publishes every time slice as soon as the time slider applies it', () => {
      const { appliedTimeslice$, mountTimeSlider, timeslice$ } = buildSetup({
        autoApplyFilters: true,
      });
      mountTimeSlider();
      expect(timeslice$.value).toEqual(fullRange);

      appliedTimeslice$.next(firstSlice);
      expect(timeslice$.value).toEqual(firstSlice);

      appliedTimeslice$.next(secondSlice);
      expect(timeslice$.value).toEqual(secondSlice);
    });

    test('drops the time slice when the time slider is removed', () => {
      const { children$, mountTimeSlider, timeslice$ } = buildSetup({
        autoApplyFilters: true,
        initialTimeslice: firstSlice,
      });
      mountTimeSlider();
      expect(timeslice$.value).toEqual(firstSlice);

      children$.next({});
      expect(timeslice$.value).toBeUndefined();
    });

    test('treats an incomplete time slice as no time slice', () => {
      const { appliedTimeslice$, mountTimeSlider, timeslice$ } = buildSetup({
        autoApplyFilters: true,
        initialTimeslice: firstSlice,
      });
      mountTimeSlider();

      appliedTimeslice$.next([] as unknown as TimeSlice);
      expect(timeslice$.value).toBeUndefined();
    });
  });

  describe('with auto-apply off', () => {
    test('publishes the saved time slice once the time slider has loaded', () => {
      const { mountTimeSlider, timeslice$ } = buildSetup({
        autoApplyFilters: false,
        initialTimeslice: firstSlice,
      });
      expect(timeslice$.value).toBeUndefined();

      mountTimeSlider();
      expect(timeslice$.value).toEqual(firstSlice);
    });

    test('stages a changed time slice until it is published', () => {
      const {
        appliedTimeslice$,
        mountTimeSlider,
        publishTimeslice,
        timeslice$,
        unpublishedTimeslice$,
      } = buildSetup({ autoApplyFilters: false });
      mountTimeSlider();

      appliedTimeslice$.next(firstSlice);
      expect(unpublishedTimeslice$.value).toEqual(firstSlice);
      expect(timeslice$.value).toEqual(fullRange);

      // a second change before applying replaces the staged one
      appliedTimeslice$.next(secondSlice);
      expect(unpublishedTimeslice$.value).toEqual(secondSlice);
      expect(timeslice$.value).toEqual(fullRange);

      publishTimeslice();
      expect(timeslice$.value).toEqual(secondSlice);
    });

    test('does not publish again when the staged time slice is the published one', () => {
      const { appliedTimeslice$, mountTimeSlider, publishTimeslice, timeslice$ } = buildSetup({
        autoApplyFilters: false,
      });
      mountTimeSlider();
      const published = jest.fn();
      const subscription = timeslice$.subscribe(published);
      published.mockClear();

      // moving to another slice and back leaves nothing to apply
      appliedTimeslice$.next(firstSlice);
      appliedTimeslice$.next([...fullRange]);
      publishTimeslice();

      expect(published).not.toHaveBeenCalled();
      subscription.unsubscribe();
    });

    test('turning auto-apply on publishes the staged time slice', () => {
      const { appliedTimeslice$, autoApplyFilters$, mountTimeSlider, timeslice$ } = buildSetup({
        autoApplyFilters: false,
      });
      mountTimeSlider();

      appliedTimeslice$.next(firstSlice);
      expect(timeslice$.value).toEqual(fullRange);

      autoApplyFilters$.next(true);
      expect(timeslice$.value).toEqual(firstSlice);
    });

    test('a reset publishes the time slice that the time slider was reset to', async () => {
      const { appliedTimeslice$, forcePublish$, mountTimeSlider, publishTimeslice, timeslice$ } =
        buildSetup({ autoApplyFilters: false });
      mountTimeSlider();

      appliedTimeslice$.next(firstSlice);
      publishTimeslice();

      // a further change is staged, but not applied
      appliedTimeslice$.next(secondSlice);
      expect(timeslice$.value).toEqual(firstSlice);

      // like the real dashboard, the children are reset before the publish is forced
      appliedTimeslice$.next(fullRange);
      forcePublish$.next();
      await flush();

      expect(timeslice$.value).toEqual(fullRange);
    });
  });

  test('stops following the time slider after cleanup', () => {
    const { appliedTimeslice$, cleanup, mountTimeSlider, timeslice$, unpublishedTimeslice$ } =
      buildSetup({ autoApplyFilters: true });
    mountTimeSlider();
    cleanup();

    appliedTimeslice$.next(firstSlice);

    expect(unpublishedTimeslice$.value).toEqual(fullRange);
    expect(timeslice$.value).toEqual(fullRange);
  });
});

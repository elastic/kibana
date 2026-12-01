/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { pick } from 'lodash';
import {
  BehaviorSubject,
  Subject,
  combineLatest,
  distinctUntilChanged,
  firstValueFrom,
  map,
} from 'rxjs';

import type { Filter } from '@kbn/es-query';

import { initializeFiltersManager } from './filters_manager';
import type { initializeLayoutManager } from './layout_manager';
import type { initializeSettingsManager } from './settings_manager';
import type { initializeUnifiedSearchManager } from './unified_search_manager';

interface MockChild {
  uuid: string;
  required$?: BehaviorSubject<boolean | undefined>;
  setRequired?: (required: boolean | undefined) => void;
  blockingError$?: BehaviorSubject<Error | undefined>;
  filtersLoading$?: BehaviorSubject<boolean>;
  appliedFilters$?: BehaviorSubject<Filter[] | undefined>;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

/** Sets a value on a subject, then waits for the manager to settle */
const emit = async <T>(subject: BehaviorSubject<T>, value: T): Promise<void> => {
  subject.next(value);
  await flush();
};

/** Like the real controls, a filter is tagged with the control that outputs it */
const filterFrom = (uuid: string, key: string = uuid): Filter =>
  ({ meta: { key, controlledBy: uuid } }) as Filter;

const region = {
  meta: { key: 'region', controlledBy: 'control1' },
  query: { match_phrase: { region: 'EU' } },
} as Filter;

/** A mounted control that applies filters; a required control is satisfied once one of its filters is published */
const buildControl = (
  uuid: string,
  {
    required = false,
    loading = false,
    filters,
  }: { required?: boolean; loading?: boolean; filters?: Filter[] } = {}
) => {
  const required$ = new BehaviorSubject<boolean | undefined>(required);
  return {
    uuid,
    required$,
    setRequired: (next: boolean | undefined) => required$.next(next),
    blockingError$: new BehaviorSubject<Error | undefined>(undefined),
    filtersLoading$: new BehaviorSubject<boolean>(loading),
    appliedFilters$: new BehaviorSubject<Filter[] | undefined>(filters),
  };
};

type FiltersManager = ReturnType<typeof initializeFiltersManager>;

const expectPublished = (filtersManager: FiltersManager, expected: Filter[] | undefined): void =>
  expect(filtersManager.api.publishedChildFilters$.value).toEqual(expected);

const expectHasUnpublished = async (
  filtersManager: FiltersManager,
  expected: boolean
): Promise<void> =>
  expect(await firstValueFrom(filtersManager.api.hasUnpublishedFilters$)).toBe(expected);

const buildSetup = (
  pinnedPanelIds: string[] = [],
  {
    autoApplyFilters = true,
    initiallyAwaitingFilters = false,
  }: { autoApplyFilters?: boolean; initiallyAwaitingFilters?: boolean } = {}
) => {
  const children$ = new BehaviorSubject<{ [uuid: string]: MockChild }>({});
  const layout$ = new BehaviorSubject({
    panels: {},
    sections: {},
    pinnedPanels: Object.fromEntries(pinnedPanelIds.map((id) => [id, { order: 0 }])),
  });
  // lets tests force the pending state on top of the one derived from the registered children
  const childApisPending$ = new BehaviorSubject<boolean>(false);
  const visibleChildren$ = new BehaviorSubject<string[] | undefined>(undefined);
  // by default, every child is rendered; tests can narrow this down via `setVisibleChildren`.
  // Like the real layout manager, it emits a new array on every layout change.
  const renderedIds$ = combineLatest([children$, visibleChildren$, layout$]).pipe(
    // like the real layout manager, pinned panels are always rendered
    map(([children, visible, layout]) => [
      ...Object.keys(layout.pinnedPanels),
      ...(visible ?? Object.keys(children)).filter((id) => !(id in layout.pinnedPanels)),
    ])
  );
  // like the real layout manager, pending while some rendered child hasn't registered its API yet
  const derivedChildApisPending$ = combineLatest([children$, renderedIds$, childApisPending$]).pipe(
    map(([children, ids, forced]) => forced || ids.some((id) => !children[id])),
    distinctUntilChanged()
  );
  const layoutManager = {
    api: { children$, layout$ },
    internalApi: {
      childApisPending$: derivedChildApisPending$,
      renderedChildren$: combineLatest([children$, renderedIds$]).pipe(
        map(([children, ids]) => pick(children, ids))
      ),
    },
  } as unknown as ReturnType<typeof initializeLayoutManager>;
  const autoApplyFilters$ = new BehaviorSubject<boolean>(autoApplyFilters);
  const settingsManager = {
    api: { settings: { autoApplyFilters$ } },
  } as unknown as ReturnType<typeof initializeSettingsManager>;
  const unifiedSearchFilters$ = new BehaviorSubject<Filter[] | undefined>(undefined);
  const unifiedSearchManager = {
    internalApi: { unifiedSearchFilters$ },
  } as unknown as ReturnType<typeof initializeUnifiedSearchManager>;

  const forcePublish$ = new Subject<void>();
  const awaitingRequiredFilters$ = new BehaviorSubject<boolean>(initiallyAwaitingFilters);
  const filtersManager = initializeFiltersManager(
    unifiedSearchManager,
    layoutManager,
    settingsManager,
    forcePublish$,
    awaitingRequiredFilters$
  );

  const setChildren = (children: MockChild[]) =>
    children$.next(Object.fromEntries(children.map((child) => [child.uuid, child])));

  const setVisibleChildren = (ids: string[]) => visibleChildren$.next(ids);

  return {
    filtersManager,
    awaitingRequiredFilters$,
    forcePublish$,
    layout$,
    unifiedSearchFilters$,
    autoApplyFilters$,
    childApisPending$,
    setChildren,
    setVisibleChildren,
  };
};

describe('filters manager: awaiting required filters', () => {
  test('is false when no pinned child is required', async () => {
    const { awaitingRequiredFilters$, setChildren } = buildSetup(['control1', 'control2']);
    setChildren([{ uuid: 'control1' }, buildControl('control2')]);
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(false);
  });

  test('is true until every required pinned child has a published filter', async () => {
    const { awaitingRequiredFilters$, setChildren } = buildSetup(['control1', 'control2']);
    const control2 = buildControl('control2', { required: true });
    setChildren([buildControl('control1', { required: true, filters: [region] }), control2]);
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(true);

    await emit(control2.appliedFilters$, [filterFrom('control2')]);
    expect(awaitingRequiredFilters$.value).toBe(false);
  });

  test("another child's filter does not satisfy a required child", async () => {
    const { awaitingRequiredFilters$, setChildren } = buildSetup(['control1', 'control2']);
    setChildren([
      buildControl('control1', { required: true }),
      buildControl('control2', { filters: [filterFrom('control2')] }),
    ]);
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(true);
  });

  test('ignores children that are not pinned', async () => {
    const { awaitingRequiredFilters$, setChildren } = buildSetup(['control1']);
    setChildren([buildControl('control1'), buildControl('gridPanel', { required: true })]);
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(false);
  });

  test('re-evaluates when a mounted panel becomes pinned', async () => {
    const { awaitingRequiredFilters$, layout$, setChildren } = buildSetup([]);
    setChildren([buildControl('control1', { required: true })]);
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(false);

    await emit(layout$, { ...layout$.value, pinnedPanels: { control1: { order: 0 } } });
    expect(awaitingRequiredFilters$.value).toBe(true);
  });

  describe('a change to which children are required, with auto-apply off', () => {
    const setup = async () => {
      const result = buildSetup(['control1'], { autoApplyFilters: false });
      const control = buildControl('control1', { required: true });
      result.setChildren([control]);
      await flush();
      expect(result.awaitingRequiredFilters$.value).toBe(true);
      return { ...result, control };
    };

    test('a control that is made optional is no longer awaited, without an Apply', async () => {
      const { filtersManager, awaitingRequiredFilters$, control } = await setup();
      await emit(control.required$, false);
      expect(awaitingRequiredFilters$.value).toBe(false);
      await expectHasUnpublished(filtersManager, false);
    });

    test('a control that is made required is awaited, without an Apply', async () => {
      const { awaitingRequiredFilters$, control } = await setup();
      await emit(control.required$, false);
      await emit(control.required$, true);
      expect(awaitingRequiredFilters$.value).toBe(true);
    });

    test('a control that is unpinned is no longer awaited, without an Apply', async () => {
      const { filtersManager, awaitingRequiredFilters$, layout$ } = await setup();
      await emit(layout$, { ...layout$.value, pinnedPanels: {} });
      expect(awaitingRequiredFilters$.value).toBe(false);
      await expectHasUnpublished(filtersManager, false);
    });

    test('a control with a blocking error is not awaited, since it can never output a filter', async () => {
      const { awaitingRequiredFilters$, control } = await setup();
      await emit(control.blockingError$, new Error('data view not found'));
      expect(awaitingRequiredFilters$.value).toBe(false);

      await emit(control.blockingError$, undefined);
      expect(awaitingRequiredFilters$.value).toBe(true);
    });

    test("making a control required drops the grid controls' published filters, without flagging a change", async () => {
      const { filtersManager, awaitingRequiredFilters$, setChildren } = buildSetup(['control1'], {
        autoApplyFilters: false,
      });
      const gridFilter = filterFrom('gridControl');
      const control = buildControl('control1');
      setChildren([control, buildControl('gridControl', { filters: [gridFilter] })]);
      await flush();
      expectPublished(filtersManager, [gridFilter]);
      const states: boolean[] = [];
      filtersManager.api.hasUnpublishedFilters$.subscribe((value) => states.push(value));

      control.required$.next(true);
      expect(awaitingRequiredFilters$.value).toBe(true);
      expectPublished(filtersManager, undefined);
      await flush();
      expect(states).toEqual([false]);
    });
  });

  describe('until every pinned control has mounted', () => {
    test('keeps the initial value instead of reflecting the mounted subset of controls', async () => {
      const { filtersManager, awaitingRequiredFilters$, setChildren } = buildSetup(
        ['control1', 'control2'],
        { initiallyAwaitingFilters: true }
      );
      const control1 = buildControl('control1', { required: true });
      setChildren([control1]);
      await flush();
      expect(awaitingRequiredFilters$.value).toBe(true);

      // publishing while control2 is still unmounted must not reveal the grid either
      await emit(control1.appliedFilters$, [region]);
      expectPublished(filtersManager, [region]);
      expect(awaitingRequiredFilters$.value).toBe(true);

      // the empty required controls are still awaiting a selection, but fetching must resume
      // so that they can load their options
      const control2 = buildControl('control2', { required: true });
      setChildren([control1, control2]);
      await flush();
      expect(awaitingRequiredFilters$.value).toBe(true);
      expect(await firstValueFrom(filtersManager.internalApi.initialPublishPending$)).toBe(false);

      await emit(control2.appliedFilters$, [filterFrom('control2')]);
      expect(awaitingRequiredFilters$.value).toBe(false);
    });

    test('keeps the last value while a pinned control that is added after the first mount has not mounted', async () => {
      const { awaitingRequiredFilters$, layout$, setChildren } = buildSetup(['control1'], {
        initiallyAwaitingFilters: true,
      });
      setChildren([buildControl('control1')]);
      await flush();
      expect(awaitingRequiredFilters$.value).toBe(false);

      // a new pinned control is in the layout but has not registered its api yet
      layout$.next({
        ...layout$.value,
        pinnedPanels: { control1: { order: 0 }, control2: { order: 1 } },
      });
      await flush();
      expect(awaitingRequiredFilters$.value).toBe(false);

      setChildren([buildControl('control1'), buildControl('control2', { required: true })]);
      await flush();
      expect(awaitingRequiredFilters$.value).toBe(true);
    });

    test('keeps awaiting while the required control that replaces an awaited one has not mounted', async () => {
      const { awaitingRequiredFilters$, layout$, setChildren } = buildSetup(['control1'], {
        initiallyAwaitingFilters: true,
      });
      setChildren([buildControl('control1', { required: true })]);
      await flush();
      expect(awaitingRequiredFilters$.value).toBe(true);

      // e.g. another version of the dashboard is previewed: its control is in the layout but has not mounted
      await emit(layout$, { ...layout$.value, pinnedPanels: { control2: { order: 0 } } });
      expect(awaitingRequiredFilters$.value).toBe(true);

      setChildren([buildControl('control2', { required: true })]);
      await flush();
      expect(awaitingRequiredFilters$.value).toBe(true);
    });
  });
});

describe('filters manager: initial publish', () => {
  test('a fast control does not consume the initial publish before slower controls register', async () => {
    const { filtersManager, setChildren } = buildSetup(['fast', 'slow'], {
      autoApplyFilters: false,
    });
    const fastFilter = { meta: { key: 'fast' } } as Filter;
    const slowFilter = { meta: { key: 'slow' } } as Filter;
    const fast = buildControl('fast', { filters: [fastFilter] });
    setChildren([fast]);
    await flush();
    // the slow control hasn't registered yet, so nothing may be published
    expectPublished(filtersManager, undefined);

    const slow = buildControl('slow', { loading: true });
    setChildren([fast, slow]);
    await flush();
    // registered but still computing its filters
    expectPublished(filtersManager, undefined);

    slow.appliedFilters$.next([slowFilter]);
    await emit(slow.filtersLoading$, false);
    expectPublished(filtersManager, [fastFilter, slowFilter]);
  });

  describe.each([
    ['children finish loading before they mount', false],
    ['children are still loading when they mount', true],
  ])('two required controls with auto-apply off, %s', (_title, loadingOnMount) => {
    test('the first selection after load is not published automatically', async () => {
      const { filtersManager, awaitingRequiredFilters$, setChildren } = buildSetup(
        ['control1', 'control2'],
        // awaiting is resolved from the saved state before any control mounts
        { autoApplyFilters: false, initiallyAwaitingFilters: true }
      );
      const control1 = buildControl('control1', { required: true, loading: loadingOnMount });
      const control2 = buildControl('control2', { required: true, loading: loadingOnMount });
      setChildren([control1]);
      // the initial value holds until every pinned control has mounted, even if it is still loading
      expect(awaitingRequiredFilters$.value).toBe(true);
      await flush();
      expect(awaitingRequiredFilters$.value).toBe(true);
      setChildren([control1, control2]);
      await flush();
      // the grid stays hidden once the required controls mount, even if they are still loading
      expect(awaitingRequiredFilters$.value).toBe(true);
      control1.filtersLoading$.next(false);
      await emit(control2.filtersLoading$, false);
      expect(awaitingRequiredFilters$.value).toBe(true);

      control1.filtersLoading$.next(true);
      control1.appliedFilters$.next([region]);
      await emit(control1.filtersLoading$, false);
      expect(filtersManager.internalApi.unpublishedChildFilters$.value).toEqual([region]);
      expectPublished(filtersManager, undefined);
      expect(awaitingRequiredFilters$.value).toBe(true);
    });
  });

  test('saved grid control selections are published when the grid first opens after the awaiting screen', async () => {
    const { filtersManager, awaitingRequiredFilters$, setChildren, setVisibleChildren } =
      buildSetup(['required'], { autoApplyFilters: false, initiallyAwaitingFilters: true });
    const saved = { meta: { key: 'saved' }, query: { match_phrase: { saved: 'x' } } } as Filter;
    const selection = filterFrom('required');
    const requiredChild = buildControl('required', { required: true });
    const gridChild = buildControl('grid', { filters: [saved] });
    // the grid is replaced by the awaiting screen, so its panels have not mounted
    setVisibleChildren(['required']);
    setChildren([requiredChild]);
    // like the real layout manager, the grid becomes visible as soon as the published awaiting state clears
    awaitingRequiredFilters$.subscribe((awaiting) =>
      setVisibleChildren(awaiting ? ['required'] : ['required', 'grid'])
    );
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(true);

    // viewer selects a required value and applies
    await emit(requiredChild.appliedFilters$, [selection]);
    filtersManager.api.publishFilters();
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(false);

    // the grid's panels are rendered now, but only register their APIs afterwards
    await flush();
    setChildren([requiredChild, gridChild]);
    await flush();

    expect(filtersManager.internalApi.unpublishedChildFilters$.value).toEqual([selection, saved]);
    expectPublished(filtersManager, [selection, saved]);
  });

  test('initialPublishPending$ is true on load and from the grid opening, until the rendered children are published', async () => {
    const { filtersManager, awaitingRequiredFilters$, childApisPending$, setChildren } = buildSetup(
      ['control1'],
      { initiallyAwaitingFilters: true }
    );
    const pinnedFilter = filterFrom('control1');
    const gridFilter = filterFrom('gridControl');
    const states: Array<{ pending: boolean; published: Filter[] | undefined }> = [];
    filtersManager.internalApi.initialPublishPending$.subscribe((pending) => {
      states.push({ pending, published: filtersManager.api.publishedChildFilters$.value });
    });
    // like the real layout manager, the grid's children are pending from the moment the grid opens
    awaitingRequiredFilters$.subscribe((awaiting) => {
      if (!awaiting) childApisPending$.next(true);
    });

    const control = buildControl('control1', { required: true });
    setChildren([control]);
    await flush();
    // the pinned controls have reported on the waiting screen
    expect(states).toEqual([
      { pending: true, published: undefined },
      { pending: false, published: undefined },
    ]);

    // the required control gets its selection, which opens the grid
    await emit(control.appliedFilters$, [pinnedFilter]);
    expect(awaitingRequiredFilters$.value).toBe(false);
    // only the pinned selection is published so far, and fetching is held back
    expect(states[states.length - 1]).toEqual({ pending: true, published: [pinnedFilter] });

    // a slower grid control registers with its saved selection
    setChildren([control, buildControl('gridControl', { filters: [gridFilter] })]);
    await emit(childApisPending$, false);
    expect(states[states.length - 1]).toEqual({
      pending: false,
      published: [pinnedFilter, gridFilter],
    });
    expect(states.filter(({ pending }) => !pending)).toHaveLength(2);
  });
});

describe('filters manager: applying changes', () => {
  test('only changes the awaiting state once the filters are published', async () => {
    const { filtersManager, awaitingRequiredFilters$, setChildren } = buildSetup(['control1'], {
      autoApplyFilters: false,
    });
    const control = buildControl('control1', { required: true });
    const { appliedFilters$ } = control;
    setChildren([control]);
    await emit(appliedFilters$, [region]);
    expectPublished(filtersManager, [region]);

    // the required selection is cleared, but the cleared filters are not yet published
    await emit(appliedFilters$, undefined);
    expect(awaitingRequiredFilters$.value).toBe(false);

    filtersManager.api.publishFilters();
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(true);

    // a new selection is made, but it is not yet published
    await emit(appliedFilters$, [region]);
    expect(awaitingRequiredFilters$.value).toBe(true);
    expectPublished(filtersManager, undefined);

    filtersManager.api.publishFilters();
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(false);
    expectPublished(filtersManager, [region]);
  });

  test('publishing while a control is still computing its filters keeps what is published', async () => {
    const { filtersManager, awaitingRequiredFilters$, setChildren } = buildSetup(['control1'], {
      autoApplyFilters: false,
    });
    const control = buildControl('control1', { required: true, filters: [region] });
    setChildren([control]);
    await flush();
    expectPublished(filtersManager, [region]);

    // the required selection is cleared, but the control is still computing its filters
    await emit(control.filtersLoading$, true);
    filtersManager.api.publishFilters();
    expect(awaitingRequiredFilters$.value).toBe(false);
    expectPublished(filtersManager, [region]);

    control.appliedFilters$.next(undefined);
    await emit(control.filtersLoading$, false);
    filtersManager.api.publishFilters();
    expect(awaitingRequiredFilters$.value).toBe(true);
    expectPublished(filtersManager, undefined);
  });

  test('turning auto-apply on publishes the staged changes', async () => {
    const { filtersManager, setChildren, autoApplyFilters$ } = buildSetup(['control1'], {
      autoApplyFilters: false,
    });
    const control = buildControl('control1');
    setChildren([control]);
    await flush();

    await emit(control.appliedFilters$, [region]);
    expectPublished(filtersManager, undefined);
    await expectHasUnpublished(filtersManager, true);

    await emit(autoApplyFilters$, true);
    expectPublished(filtersManager, [region]);
    await expectHasUnpublished(filtersManager, false);
  });

  test("the apply that hides the grid also drops the grid controls' filters", async () => {
    const { filtersManager, setChildren, setVisibleChildren } = buildSetup(['control1'], {
      autoApplyFilters: false,
    });
    const pinnedFilter = filterFrom('control1');
    const gridFilter = filterFrom('gridControl');
    const control = buildControl('control1', { required: true, filters: [pinnedFilter] });
    setChildren([control, buildControl('gridControl', { filters: [gridFilter] })]);
    await flush();
    filtersManager.api.publishFilters();
    expectPublished(filtersManager, [pinnedFilter, gridFilter]);

    // the required control is cleared: nothing is published until Apply
    await emit(control.appliedFilters$, undefined);
    expectPublished(filtersManager, [pinnedFilter, gridFilter]);

    filtersManager.api.publishFilters();
    setVisibleChildren([]); // the real layout manager hides the grid once awaiting is published
    await flush();

    expect(filtersManager.api.awaitingRequiredFilters$.value).toBe(true);
    expectPublished(filtersManager, undefined);
    await expectHasUnpublished(filtersManager, false);
    // hiding the grid leaves only published pinned children, so fetching must not stay held back
    expect(await firstValueFrom(filtersManager.internalApi.initialPublishPending$)).toBe(false);
  });
});

describe('filters manager: removed children', () => {
  test('a deleted panel is staged like any other change rather than published', async () => {
    const { filtersManager, setChildren } = buildSetup(['pinned'], { autoApplyFilters: false });
    const gridFilter = filterFrom('grid');
    setChildren([buildControl('pinned'), buildControl('grid', { filters: [gridFilter] })]);
    await flush();
    expectPublished(filtersManager, [gridFilter]);

    // like the real layout manager, deleting a panel removes it from the children
    setChildren([buildControl('pinned')]);
    await flush();
    expectPublished(filtersManager, [gridFilter]);
    await expectHasUnpublished(filtersManager, true);
  });
});

describe('filters manager: reset', () => {
  test("a reset publishes the controls' new filters and awaiting state once they have reported", async () => {
    const { filtersManager, awaitingRequiredFilters$, forcePublish$, setChildren } = buildSetup(
      ['control1'],
      {
        autoApplyFilters: false,
      }
    );
    // initial state: a required control with no selection
    const control = buildControl('control1', { required: true, loading: true });
    const { appliedFilters$, filtersLoading$ } = control;
    setChildren([control]);
    await flush();
    // the control finishes loading, which completes the initial publish
    await emit(filtersLoading$, false);
    expect(awaitingRequiredFilters$.value).toBe(true);

    // reset to a state with a saved selection: the mounted control applies it and recomputes its filter later
    // the control flags that it is loading as soon as the reset applies its new state
    filtersLoading$.next(true);
    forcePublish$.next();
    await flush();
    appliedFilters$.next([region]);
    await emit(filtersLoading$, false);

    expectPublished(filtersManager, [region]);
    expect(awaitingRequiredFilters$.value).toBe(false);
  });

  test('a reset that changes no filters does not leave a pending publish that applies a later change', async () => {
    const { filtersManager, forcePublish$, setChildren } = buildSetup(['control1'], {
      autoApplyFilters: false,
    });
    const control = buildControl('control1', { loading: true });
    setChildren([control]);
    await flush();
    await emit(control.filtersLoading$, false);

    // the reset leaves the controls untouched, so nothing is pushed
    forcePublish$.next();
    await flush();

    // a later user selection must wait for the user to apply it
    await emit(control.appliedFilters$, [region]);
    expect(filtersManager.internalApi.unpublishedChildFilters$.value).toEqual([region]);
    expectPublished(filtersManager, undefined);
    await expectHasUnpublished(filtersManager, true);
  });
});

describe('filters manager: child filters', () => {
  test('filters$ combines the published child filters with the unified search filters', async () => {
    const { filtersManager, setChildren, unifiedSearchFilters$ } = buildSetup(['control1']);
    const searchFilter = { meta: { key: 'search' } } as Filter;
    setChildren([buildControl('control1', { filters: [region] })]);
    await flush();
    expect(filtersManager.api.filters$.value).toEqual([region]);

    unifiedSearchFilters$.next([searchFilter]);
    expect(filtersManager.api.filters$.value).toEqual([region, searchFilter]);

    unifiedSearchFilters$.next(undefined);
    expect(filtersManager.api.filters$.value).toEqual([region]);
  });

  test('childFiltersSettled$ tracks pending child APIs and child filter computation', async () => {
    const { filtersManager, childApisPending$, setChildren } = buildSetup(['control1']);
    const control = buildControl('control1', { required: true });
    const { filtersLoading$ } = control;
    const settledStates: boolean[] = [];
    filtersManager.api.childFiltersSettled$.subscribe((settled) => settledStates.push(settled));
    setChildren([control]);
    await flush();
    // awaiting a required selection alone does not count as unsettled
    expect(settledStates.at(-1)).toBe(true);

    await emit(childApisPending$, true);
    expect(settledStates.at(-1)).toBe(false);

    await emit(childApisPending$, false);
    expect(settledStates.at(-1)).toBe(true);

    await emit(filtersLoading$, true);
    expect(settledStates.at(-1)).toBe(false);

    await emit(filtersLoading$, false);
    expect(settledStates.at(-1)).toBe(true);
  });
});

describe('filters manager: rendered children', () => {
  test("does not stage the hidden grid's filters while awaiting, and stages them again once the grid is shown", async () => {
    const { filtersManager, awaitingRequiredFilters$, setChildren } = buildSetup(['control1'], {
      autoApplyFilters: false,
      initiallyAwaitingFilters: true,
    });
    const pinnedFilter = filterFrom('control1');
    const gridFilter = filterFrom('gridControl');
    const control = buildControl('control1', { required: true });
    // the grid control's API lingers from before the grid was hidden
    setChildren([control, buildControl('gridControl', { filters: [gridFilter] })]);
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(true);
    expect(filtersManager.internalApi.unpublishedChildFilters$.value).toBeUndefined();

    await emit(control.appliedFilters$, [pinnedFilter]);
    expect(filtersManager.internalApi.unpublishedChildFilters$.value).toEqual([pinnedFilter]);

    filtersManager.api.publishFilters();
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(false);
    expectPublished(filtersManager, [pinnedFilter, gridFilter]);
  });

  test("keeps applying the filters of a collapsed section's controls, without flagging a change", async () => {
    const { filtersManager, setChildren, setVisibleChildren } = buildSetup(['control1'], {
      autoApplyFilters: false,
    });
    const sectionFilter = filterFrom('sectionControl');
    setChildren([
      buildControl('control1'),
      buildControl('sectionControl', { filters: [sectionFilter] }),
    ]);
    await flush();
    expectPublished(filtersManager, [sectionFilter]);

    // the section is collapsed: its control is no longer rendered, but its API lingers
    setVisibleChildren([]);
    await flush();
    expectPublished(filtersManager, [sectionFilter]);
    await expectHasUnpublished(filtersManager, false);
  });

  test('ignores filtersLoading$ of children that are not rendered, so the restored required selection can publish', async () => {
    const { filtersManager, setChildren, setVisibleChildren } = buildSetup(['control1']);
    const requiredFilter = filterFrom('control1');
    const required = buildControl('control1', { required: true });
    // a grid control that unmounted: its subscriptions are gone, so nothing ever resets its loading state
    const unmountedGrid = buildControl('grid1', { loading: true });
    setChildren([required, unmountedGrid]);
    setVisibleChildren(['control1']);
    await flush();

    const settledStates: boolean[] = [];
    filtersManager.api.childFiltersSettled$.subscribe((settled) => settledStates.push(settled));

    await emit(required.appliedFilters$, [requiredFilter]);

    expect(settledStates.at(-1)).toBe(true);
    expect(filtersManager.internalApi.unpublishedChildFilters$.value).toEqual([requiredFilter]);
    expect(filtersManager.api.filters$.value).toEqual([requiredFilter]);

    // once the child is rendered again, its loading state counts
    setVisibleChildren(['control1', 'grid1']);
    await flush();
    expect(settledStates.at(-1)).toBe(false);
  });

  test('does not re-push filters when the layout changes but the rendered children do not', async () => {
    const { filtersManager, layout$, setChildren } = buildSetup(['control1']);
    setChildren([buildControl('control1')]);
    await flush();

    const unpublished: Array<Filter[] | undefined> = [];
    filtersManager.internalApi.unpublishedChildFilters$.subscribe((childFilters) =>
      unpublished.push(childFilters)
    );
    await flush();
    const unpublishedCount = unpublished.length;

    // e.g. every undo / redo step and every panel resize emits a new layout
    layout$.next({ ...layout$.value });
    await emit(layout$, { ...layout$.value });

    expect(unpublished.length).toBe(unpublishedCount);
  });
});

describe('filters manager: cleanup', () => {
  test('stops tracking children, staging and publishing filters after cleanup', async () => {
    const { filtersManager, awaitingRequiredFilters$, setChildren, unifiedSearchFilters$ } =
      buildSetup(['control1']);
    const control = buildControl('control1', { required: true });
    setChildren([control]);
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(true);

    filtersManager.cleanup();
    control.appliedFilters$.next([region]);
    unifiedSearchFilters$.next([region]);
    await emit(control.required$, false);
    expect(awaitingRequiredFilters$.value).toBe(true);
    expect(filtersManager.internalApi.unpublishedChildFilters$.value).toBeUndefined();
    expectPublished(filtersManager, undefined);
    expect(filtersManager.api.filters$.value).toEqual([]);
  });
});

describe('filters manager: hasUnpublishedFilters$ while the children settle', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const city = { meta: { key: 'city' }, query: { match_phrase: { city: 'Paris' } } } as Filter;

  /** like a real control: flags that it is loading as soon as its selection changes, and outputs its filter later */
  const select = async (
    control: ReturnType<typeof buildControl>,
    filters: Filter[] | undefined
  ) => {
    control.filtersLoading$.next(true);
    await tick();
    control.appliedFilters$.next(filters);
    await emit(control.filtersLoading$, false);
  };

  test('changes once per settled change, including when a selection is undone', async () => {
    const { filtersManager, setChildren } = buildSetup(['control1'], { autoApplyFilters: false });
    const control = buildControl('control1');
    setChildren([control]);
    await flush();

    const states: boolean[] = [];
    filtersManager.api.hasUnpublishedFilters$.subscribe((value) => states.push(value));
    expect(states).toEqual([false]);

    await select(control, [region]);
    expect(states).toEqual([false, true]);

    // another pending selection keeps it flagged throughout
    await select(control, [city]);
    expect(states).toEqual([false, true]);

    // back to what is published: no stale `true` once loading is done but before the filters are staged
    await select(control, undefined);
    expect(states).toEqual([false, true, false]);
  });

  test('holds its value while a control is loading', async () => {
    const { filtersManager, setChildren } = buildSetup(['control1'], { autoApplyFilters: false });
    const control = buildControl('control1');
    setChildren([control]);
    await flush();
    await select(control, [region]);

    const states: boolean[] = [];
    filtersManager.api.hasUnpublishedFilters$.subscribe((value) => states.push(value));
    await emit(control.filtersLoading$, true);
    expect(states).toEqual([true]);

    control.appliedFilters$.next(undefined);
    await emit(control.filtersLoading$, false);
    expect(states).toEqual([true, false]);
  });

  test('is never flagged by the saved filters that the initial publish applies', async () => {
    const { filtersManager, setChildren } = buildSetup(['control1'], { autoApplyFilters: false });
    const states: boolean[] = [];
    filtersManager.api.hasUnpublishedFilters$.subscribe((value) => states.push(value));

    const control = buildControl('control1', { loading: true });
    setChildren([control]);
    await flush();
    control.appliedFilters$.next([region]);
    await emit(control.filtersLoading$, false);

    expectPublished(filtersManager, [region]);
    expect(states).toEqual([false]);
  });
});

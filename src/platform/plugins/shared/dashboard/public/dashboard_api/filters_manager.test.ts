/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import deepEqual from 'fast-deep-equal';
import { pick, xor } from 'lodash';
import {
  BehaviorSubject,
  Subject,
  combineLatest,
  distinctUntilChanged,
  firstValueFrom,
  map,
  pairwise,
} from 'rxjs';

import type { Filter } from '@kbn/es-query';

import { initializeFiltersManager } from './filters_manager';
import type { initializeLayoutManager } from './layout_manager';
import type { initializeSettingsManager } from './settings_manager';
import type { initializeUnifiedSearchManager } from './unified_search_manager';

interface MockChild {
  uuid: string;
  awaitingRequiredFilters$?: BehaviorSubject<boolean>;
  filtersLoading$?: BehaviorSubject<boolean>;
  appliedFilters$?: BehaviorSubject<Filter[] | undefined>;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

/** Sets a value on a subject, then waits for the manager to settle */
const emit = async <T>(subject: BehaviorSubject<T>, value: T): Promise<void> => {
  subject.next(value);
  await flush();
};

const region = { meta: { key: 'region' }, query: { match_phrase: { region: 'EU' } } } as Filter;

/** A mounted control that applies filters; a control that is not required never awaits */
const buildControl = (
  uuid: string,
  {
    awaiting = false,
    loading = false,
    filters,
  }: { awaiting?: boolean; loading?: boolean; filters?: Filter[] } = {}
) => ({
  uuid,
  awaitingRequiredFilters$: new BehaviorSubject<boolean>(awaiting),
  filtersLoading$: new BehaviorSubject<boolean>(loading),
  appliedFilters$: new BehaviorSubject<Filter[] | undefined>(filters),
});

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
      // like the real layout manager, emits the ids of the sections that were collapsed or expanded
      sectionToggled$: layout$.pipe(
        map(({ sections }) =>
          Object.entries(sections as Record<string, { collapsed?: boolean }>)
            .filter(([, section]) => section.collapsed)
            .map(([id]) => id)
        ),
        distinctUntilChanged<string[]>(deepEqual),
        pairwise(),
        map(([previousCollapsed, collapsed]) => xor(previousCollapsed, collapsed))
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
  test('is false when no child publishes awaitingRequiredFilters$', async () => {
    const { awaitingRequiredFilters$, setChildren } = buildSetup(['control1']);
    setChildren([{ uuid: 'control1' }]);
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(false);
  });

  test('is true if any one of several pinned children is awaiting', async () => {
    const { awaitingRequiredFilters$, setChildren } = buildSetup(['control1', 'control2']);
    const first$ = new BehaviorSubject<boolean>(false);
    const second$ = new BehaviorSubject<boolean>(true);
    setChildren([
      { uuid: 'control1', awaitingRequiredFilters$: first$ },
      { uuid: 'control2', awaitingRequiredFilters$: second$ },
    ]);
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(true);

    await emit(second$, false);
    expect(awaitingRequiredFilters$.value).toBe(false);
  });

  test('ignores children that are not pinned', async () => {
    const { awaitingRequiredFilters$, setChildren } = buildSetup(['control1']);
    setChildren([
      buildControl('control1', { awaiting: false }),
      buildControl('gridPanel', { awaiting: true }),
    ]);
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(false);
  });

  test('re-evaluates when a mounted panel becomes pinned', async () => {
    const { awaitingRequiredFilters$, layout$, setChildren } = buildSetup([]);
    setChildren([buildControl('control1', { awaiting: true })]);
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(false);

    await emit(layout$, { ...layout$.value, pinnedPanels: { control1: { order: 0 } } });
    expect(awaitingRequiredFilters$.value).toBe(true);
  });

  test('re-evaluates when a pinned panel is unpinned', async () => {
    const { awaitingRequiredFilters$, layout$, setChildren } = buildSetup(['control1']);
    setChildren([buildControl('control1', { awaiting: true })]);
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(true);

    await emit(layout$, { ...layout$.value, pinnedPanels: {} });
    expect(awaitingRequiredFilters$.value).toBe(false);
  });

  describe('until every pinned control has mounted', () => {
    test('keeps the initial value instead of reflecting the mounted subset of controls', async () => {
      const { filtersManager, awaitingRequiredFilters$, setChildren } = buildSetup(
        ['control1', 'control2'],
        { initiallyAwaitingFilters: true }
      );
      const control1 = buildControl('control1');
      setChildren([control1]);
      await flush();
      expect(awaitingRequiredFilters$.value).toBe(true);

      // publishing while control2 is still unmounted must not reveal the grid either
      await emit(control1.appliedFilters$, [region]);
      expectPublished(filtersManager, [region]);
      expect(awaitingRequiredFilters$.value).toBe(true);

      setChildren([control1, buildControl('control2', { awaiting: false })]);
      await flush();
      expect(awaitingRequiredFilters$.value).toBe(false);
    });

    test('does not revert to the initial value when a pinned control is added after the first mount', async () => {
      const { awaitingRequiredFilters$, layout$, setChildren } = buildSetup(['control1'], {
        initiallyAwaitingFilters: true,
      });
      setChildren([buildControl('control1', { awaiting: false })]);
      await flush();
      expect(awaitingRequiredFilters$.value).toBe(false);

      // a new pinned control is in the layout but has not registered its api yet
      layout$.next({
        ...layout$.value,
        pinnedPanels: { control1: { order: 0 }, control2: { order: 1 } },
      });
      await flush();
      expect(awaitingRequiredFilters$.value).toBe(false);

      setChildren([
        buildControl('control1', { awaiting: false }),
        buildControl('control2', { awaiting: true }),
      ]);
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
      const control1 = buildControl('control1', { awaiting: true, loading: loadingOnMount });
      const control2 = buildControl('control2', { awaiting: true, loading: loadingOnMount });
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
      control1.awaitingRequiredFilters$.next(false);
      await emit(control1.filtersLoading$, false);
      expect(filtersManager.internalApi.unpublishedFilters$.value.childFilters).toEqual([region]);
      expectPublished(filtersManager, undefined);
      expect(awaitingRequiredFilters$.value).toBe(true);
    });
  });

  test('saved grid control selections are published when the grid first opens after the awaiting screen', async () => {
    const { filtersManager, awaitingRequiredFilters$, setChildren, setVisibleChildren } =
      buildSetup(['required'], { autoApplyFilters: false, initiallyAwaitingFilters: true });
    const saved = { meta: { key: 'saved' }, query: { match_phrase: { saved: 'x' } } } as Filter;
    const requiredChild = buildControl('required', { awaiting: true });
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
    requiredChild.awaitingRequiredFilters$.next(false);
    await emit(requiredChild.appliedFilters$, [region]);
    filtersManager.api.publishFilters();
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(false);

    // the grid's panels are rendered now, but only register their APIs afterwards
    await flush();
    setChildren([requiredChild, gridChild]);
    await flush();

    expect(filtersManager.internalApi.unpublishedFilters$.value.childFilters).toEqual([
      region,
      saved,
    ]);
    expectPublished(filtersManager, [region, saved]);
  });

  test('initialPublishPending$ is true on load and from the grid opening, until the rendered children are published', async () => {
    const { filtersManager, awaitingRequiredFilters$, childApisPending$, setChildren } = buildSetup(
      ['control1'],
      { initiallyAwaitingFilters: true }
    );
    const pinnedFilter = { meta: { key: 'pinned' } } as Filter;
    const gridFilter = { meta: { key: 'grid' } } as Filter;
    const states: Array<{ pending: boolean; published: Filter[] | undefined }> = [];
    filtersManager.internalApi.initialPublishPending$.subscribe((pending) => {
      states.push({ pending, published: filtersManager.api.publishedChildFilters$.value });
    });
    // like the real layout manager, the grid's children are pending from the moment the grid opens
    awaitingRequiredFilters$.subscribe((awaiting) => {
      if (!awaiting) childApisPending$.next(true);
    });

    const control = buildControl('control1', { awaiting: true });
    setChildren([control]);
    await flush();
    // the pinned controls have reported on the waiting screen
    expect(states).toEqual([
      { pending: true, published: undefined },
      { pending: false, published: undefined },
    ]);

    // the required control gets its selection, which opens the grid
    control.appliedFilters$.next([pinnedFilter]);
    await emit(control.awaitingRequiredFilters$, false);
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
    const control = buildControl('control1');
    const { appliedFilters$, awaitingRequiredFilters$: awaiting$ } = control;
    setChildren([control]);
    await emit(appliedFilters$, [region]);
    expectPublished(filtersManager, [region]);

    // the required selection is cleared, but the cleared filters are not yet published
    appliedFilters$.next(undefined);
    await emit(awaiting$, true);
    expect(awaitingRequiredFilters$.value).toBe(false);

    filtersManager.api.publishFilters();
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(true);

    // a new selection is made, but it is not yet published
    appliedFilters$.next([region]);
    await emit(awaiting$, false);
    expect(awaitingRequiredFilters$.value).toBe(true);
    expectPublished(filtersManager, undefined);

    filtersManager.api.publishFilters();
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(false);
    expectPublished(filtersManager, [region]);
  });

  test('stages the awaiting state together with the filters, once the children are done loading', async () => {
    const { filtersManager, awaitingRequiredFilters$, setChildren } = buildSetup(['control1'], {
      autoApplyFilters: false,
    });
    const control = buildControl('control1', { filters: [region] });
    setChildren([control]);
    await flush();
    expectPublished(filtersManager, [region]);

    // the required selection is cleared, but the control is still computing its filters
    control.filtersLoading$.next(true);
    await emit(control.awaitingRequiredFilters$, true);
    // publishing mid-load must not pair the new awaiting state with the filters from before
    filtersManager.api.publishFilters();
    expect(awaitingRequiredFilters$.value).toBe(false);
    expectPublished(filtersManager, [region]);

    control.appliedFilters$.next(undefined);
    await emit(control.filtersLoading$, false);
    filtersManager.api.publishFilters();
    expect(awaitingRequiredFilters$.value).toBe(true);
    expectPublished(filtersManager, undefined);
  });

  test('keeps waiting for publish when a control derives awaiting from its own appliedFilters$', async () => {
    const { filtersManager, awaitingRequiredFilters$, setChildren } = buildSetup(['control1'], {
      autoApplyFilters: false,
    });
    const control = buildControl('control1', { filters: [region] });
    const { appliedFilters$, awaitingRequiredFilters$: awaiting$ } = control;
    // like a real control, awaiting is a subscriber of appliedFilters$ and so emits before the dashboard sees the new filters
    appliedFilters$.subscribe((applied) => awaiting$.next((applied ?? []).length === 0));
    setChildren([control]);
    await flush();
    filtersManager.api.publishFilters();
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(false);

    // the selection is cleared, but not yet published: the grid must keep showing the published filters
    await emit(appliedFilters$, undefined);
    expect(awaitingRequiredFilters$.value).toBe(false);

    filtersManager.api.publishFilters();
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(true);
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
    const pinnedFilter = { meta: { key: 'pinned' } } as Filter;
    const gridFilter = { meta: { key: 'grid' } } as Filter;
    const control = buildControl('control1', { awaiting: false, filters: [pinnedFilter] });
    setChildren([control, buildControl('gridControl', { filters: [gridFilter] })]);
    await flush();
    filtersManager.api.publishFilters();
    expectPublished(filtersManager, [pinnedFilter, gridFilter]);

    // the required control is cleared: nothing is published until Apply
    control.awaitingRequiredFilters$.next(true);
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

describe('filters manager: reset', () => {
  test("a reset publishes the controls' new filters and awaiting state once they have reported", async () => {
    const { filtersManager, awaitingRequiredFilters$, forcePublish$, setChildren } = buildSetup(
      ['control1'],
      {
        autoApplyFilters: false,
      }
    );
    // initial state: a required control with no selection
    const control = buildControl('control1', { awaiting: true, loading: true });
    const { appliedFilters$, filtersLoading$, awaitingRequiredFilters$: awaiting$ } = control;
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
    awaiting$.next(false);
    await emit(filtersLoading$, false);

    expectPublished(filtersManager, [region]);
    expect(awaitingRequiredFilters$.value).toBe(false);
  });

  test('a reset that changes no filters does not leave a pending publish that applies a later change', async () => {
    const { filtersManager, forcePublish$, setChildren } = buildSetup(['control1'], {
      autoApplyFilters: false,
    });
    const control = buildControl('control1', { awaiting: false, loading: true });
    setChildren([control]);
    await flush();
    await emit(control.filtersLoading$, false);

    // the reset leaves the controls untouched, so nothing is pushed
    forcePublish$.next();
    await flush();

    // a later user selection must wait for the user to apply it
    await emit(control.appliedFilters$, [region]);
    expect(filtersManager.internalApi.unpublishedFilters$.value.childFilters).toEqual([region]);
    expectPublished(filtersManager, undefined);
    await expectHasUnpublished(filtersManager, true);
  });
});

describe('filters manager: unpublished changes', () => {
  test('flags an unpublished change when the awaiting state changes but the filters do not', async () => {
    const { filtersManager, awaitingRequiredFilters$, setChildren } = buildSetup(['control1'], {
      autoApplyFilters: false,
    });
    const awaiting$ = new BehaviorSubject<boolean>(true);
    setChildren([{ uuid: 'control1', awaitingRequiredFilters$: awaiting$ }]);
    await flush();
    filtersManager.api.publishFilters();
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(true);
    await expectHasUnpublished(filtersManager, false);

    // the control is no longer required (setRequired(false)); no filters changed
    await emit(awaiting$, false);
    expect(awaitingRequiredFilters$.value).toBe(true);
    await expectHasUnpublished(filtersManager, true);

    filtersManager.api.publishFilters();
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(false);
    await expectHasUnpublished(filtersManager, false);
  });

  test('flags an unpublished change when an awaiting control is unpinned', async () => {
    const { filtersManager, awaitingRequiredFilters$, layout$, setChildren } = buildSetup(
      ['control1'],
      { autoApplyFilters: false }
    );
    setChildren([buildControl('control1', { awaiting: true })]);
    await flush();
    filtersManager.api.publishFilters();
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(true);
    await expectHasUnpublished(filtersManager, false);

    await emit(layout$, { ...layout$.value, pinnedPanels: {} });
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

  test('childFiltersLoading$ tracks pending child APIs and child filter computation', async () => {
    const { filtersManager, childApisPending$, setChildren } = buildSetup(['control1']);
    const control = buildControl('control1', { awaiting: true });
    const { filtersLoading$ } = control;
    const loadingStates: boolean[] = [];
    filtersManager.api.childFiltersLoading$.subscribe((loading) => loadingStates.push(loading));
    setChildren([control]);
    await flush();
    // awaiting a required selection alone does not count as loading
    expect(loadingStates.at(-1)).toBe(false);

    await emit(childApisPending$, true);
    expect(loadingStates.at(-1)).toBe(true);

    await emit(childApisPending$, false);
    expect(loadingStates.at(-1)).toBe(false);

    await emit(filtersLoading$, true);
    expect(loadingStates.at(-1)).toBe(true);

    await emit(filtersLoading$, false);
    expect(loadingStates.at(-1)).toBe(false);
  });
});

describe('filters manager: rendered children', () => {
  test('excludes filters from non-rendered children while the grid is hidden, and restores them after', async () => {
    const { filtersManager, setChildren, setVisibleChildren } = buildSetup(['control1']);
    // the real layout manager hides the grid while awaiting; the mock needs to be told
    setVisibleChildren([]);
    const pinnedFilter = { meta: { key: 'pinned' } } as Filter;
    const gridFilter = { meta: { key: 'grid' } } as Filter;
    const control = buildControl('control1', { awaiting: true, filters: [pinnedFilter] });
    setChildren([control, buildControl('gridControl', { filters: [gridFilter] })]);
    await flush();
    expectPublished(filtersManager, [pinnedFilter]);

    control.awaitingRequiredFilters$.next(false);
    setVisibleChildren(['gridControl']);
    await flush();
    expectPublished(filtersManager, [pinnedFilter, gridFilter]);
  });

  test('ignores filtersLoading$ of children that are not rendered, so the restored required selection can publish', async () => {
    const { filtersManager, setChildren, setVisibleChildren } = buildSetup(['control1']);
    const requiredFilter = { meta: { key: 'required' } } as Filter;
    const required = buildControl('control1', { awaiting: true });
    // a grid control that unmounted: its subscriptions are gone, so nothing ever resets its loading state
    const unmountedGrid = buildControl('grid1', { loading: true });
    setChildren([required, unmountedGrid]);
    setVisibleChildren(['control1']);
    await flush();

    const loadingStates: boolean[] = [];
    filtersManager.api.childFiltersLoading$.subscribe((loading) => loadingStates.push(loading));

    required.awaitingRequiredFilters$.next(false);
    await emit(required.appliedFilters$, [requiredFilter]);

    expect(loadingStates.at(-1)).toBe(false);
    expect(filtersManager.internalApi.unpublishedFilters$.value.childFilters).toEqual([
      requiredFilter,
    ]);
    expect(filtersManager.api.filters$.value).toEqual([requiredFilter]);

    // once the child is rendered again, its loading state counts
    setVisibleChildren(['control1', 'grid1']);
    await flush();
    expect(loadingStates.at(-1)).toBe(true);
  });

  test('does not re-push filters when the layout changes but the rendered children do not', async () => {
    const { filtersManager, layout$, setChildren } = buildSetup(['control1']);
    setChildren([buildControl('control1')]);
    await flush();

    const unpublished: Array<Filter[] | undefined> = [];
    filtersManager.internalApi.unpublishedFilters$.subscribe(({ childFilters }) =>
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

describe('filters manager: section toggling', () => {
  describe('collapsing and expanding sections with auto-apply off', () => {
    const gridFilter = { meta: { key: 'grid', group: 's1' } } as Filter;
    const pendingFilter = { meta: { key: 'pending' } } as Filter;
    const buildGridControl = () => buildControl('grid', { filters: [gridFilter] });
    // like the real layout manager, collapsing a section changes the layout and un-renders its panels
    const setup = async (collapsedOnLoad = false) => {
      const result = buildSetup(['pinned'], { autoApplyFilters: false });
      const { layout$, setVisibleChildren } = result;
      const setCollapsed = (collapsed: boolean) => {
        layout$.next({
          ...layout$.value,
          sections: { s1: { collapsed } },
          panels: { grid: { grid: { sectionId: 's1' } } },
        } as unknown as typeof layout$.value);
        setVisibleChildren(collapsed ? [] : ['grid']);
      };
      setCollapsed(collapsedOnLoad);
      return { ...result, setCollapsed };
    };

    test('collapsing and expanding neither stages a change nor needs an Apply', async () => {
      const { filtersManager, setChildren, setCollapsed } = await setup();
      setChildren([buildControl('pinned'), buildGridControl()]);
      await flush();
      expectPublished(filtersManager, [gridFilter]);

      setCollapsed(true);
      await flush();
      expectPublished(filtersManager, undefined);
      await expectHasUnpublished(filtersManager, false);

      setCollapsed(false);
      await flush();
      expectPublished(filtersManager, [gridFilter]);
      await expectHasUnpublished(filtersManager, false);
    });

    test('a control that first mounts when its section is expanded publishes its saved filters', async () => {
      const { filtersManager, setChildren, setCollapsed } = await setup(true);
      // the section is collapsed on load, so its control has not mounted
      setChildren([buildControl('pinned')]);
      await flush();
      expectPublished(filtersManager, undefined);

      setCollapsed(false);
      setChildren([buildControl('pinned'), buildGridControl()]);
      await flush();
      expectPublished(filtersManager, [gridFilter]);
      await expectHasUnpublished(filtersManager, false);
    });

    test('leaves unrelated pending changes pending, unlike a reset', async () => {
      const { filtersManager, setChildren, setCollapsed } = await setup();
      const pinned = buildControl('pinned');
      setChildren([pinned, buildGridControl()]);
      await flush();

      // the viewer changes a pinned control but does not apply it
      await emit(pinned.appliedFilters$, [pendingFilter]);
      expectPublished(filtersManager, [gridFilter]);
      await expectHasUnpublished(filtersManager, true);

      // collapsing only removes the section's filter; the pinned change still needs an Apply
      setCollapsed(true);
      await flush();
      expectPublished(filtersManager, undefined);
      await expectHasUnpublished(filtersManager, true);

      // expanding only adds the section's filter back
      setCollapsed(false);
      await flush();
      expectPublished(filtersManager, [gridFilter]);
      await expectHasUnpublished(filtersManager, true);

      filtersManager.api.publishFilters();
      expectPublished(filtersManager, [pendingFilter, gridFilter]);
      await expectHasUnpublished(filtersManager, false);
    });

    test('a toggle does not hide the dashboard after a required selection is cleared', async () => {
      const { filtersManager, awaitingRequiredFilters$, setChildren, setCollapsed } = await setup();
      const required = buildControl('pinned', { filters: [pendingFilter] });
      setChildren([required, buildGridControl()]);
      await flush();
      expectPublished(filtersManager, [pendingFilter, gridFilter]);

      // the viewer clears the required control but does not apply it
      required.appliedFilters$.next(undefined);
      await emit(required.awaitingRequiredFilters$, true);
      await expectHasUnpublished(filtersManager, true);
      expect(awaitingRequiredFilters$.value).toBe(false);

      setCollapsed(true);
      await flush();
      expectPublished(filtersManager, [pendingFilter]);
      await expectHasUnpublished(filtersManager, true);
      expect(awaitingRequiredFilters$.value).toBe(false);

      setCollapsed(false);
      await flush();
      expectPublished(filtersManager, [pendingFilter, gridFilter]);
      await expectHasUnpublished(filtersManager, true);
      expect(awaitingRequiredFilters$.value).toBe(false);

      // only the Apply hides the grid
      filtersManager.api.publishFilters();
      expect(awaitingRequiredFilters$.value).toBe(true);
    });

    test('a toggle does not stage a change when it reorders the published filters', async () => {
      const { filtersManager, layout$, setChildren, setVisibleChildren } = await setup();
      const otherFilter = { meta: { key: 'other', group: 's2' } } as Filter;
      const setSection1Collapsed = (collapsed: boolean) => {
        layout$.next({
          ...layout$.value,
          sections: { s1: { collapsed }, s2: { collapsed: false } },
          panels: { grid: { grid: { sectionId: 's1' } }, other: { grid: { sectionId: 's2' } } },
        } as unknown as typeof layout$.value);
        setVisibleChildren(collapsed ? ['other'] : ['grid', 'other']);
      };
      setSection1Collapsed(false);
      // the first section's control comes first in the children's order
      setChildren([
        buildControl('pinned'),
        buildGridControl(),
        buildControl('other', { filters: [otherFilter] }),
      ]);
      await flush();
      expectPublished(filtersManager, [gridFilter, otherFilter]);

      setSection1Collapsed(true);
      await flush();
      expectPublished(filtersManager, [otherFilter]);
      await expectHasUnpublished(filtersManager, false);

      // the section's filter is appended, which is the same set of filters in a different order
      setSection1Collapsed(false);
      await flush();
      expectPublished(filtersManager, [otherFilter, gridFilter]);
      await expectHasUnpublished(filtersManager, false);
    });

    test('only the toggled section is affected when there are several', async () => {
      const { filtersManager, layout$, setChildren, setVisibleChildren } = await setup();
      const otherFilter = { meta: { key: 'other', group: 's2' } } as Filter;
      const other = buildControl('other', { filters: [otherFilter] });
      layout$.next({
        ...layout$.value,
        sections: { s1: { collapsed: false }, s2: { collapsed: false } },
        panels: { grid: { grid: { sectionId: 's1' } }, other: { grid: { sectionId: 's2' } } },
      } as unknown as typeof layout$.value);
      setVisibleChildren(['grid', 'other']);
      setChildren([buildControl('pinned'), buildGridControl(), other]);
      await flush();
      expectPublished(filtersManager, [gridFilter, otherFilter]);

      // the viewer changes the control in the other section but does not apply it
      other.appliedFilters$.next([
        { ...otherFilter, meta: { ...otherFilter.meta, key: 'changed' } },
      ]);
      await flush();
      await expectHasUnpublished(filtersManager, true);

      layout$.next({
        ...layout$.value,
        sections: { s1: { collapsed: true }, s2: { collapsed: false } },
      } as unknown as typeof layout$.value);
      setVisibleChildren(['other']);
      await flush();
      expectPublished(filtersManager, [otherFilter]);
      await expectHasUnpublished(filtersManager, true);
    });

    test('a deleted panel is staged like any other change rather than published', async () => {
      const { filtersManager, layout$, setChildren, setVisibleChildren } = await setup();
      setChildren([buildControl('pinned'), buildGridControl()]);
      await flush();

      // like the real layout manager, deleting a panel removes it from the layout and from the children
      layout$.next({ ...layout$.value, panels: {} } as unknown as typeof layout$.value);
      setVisibleChildren([]);
      setChildren([buildControl('pinned')]);
      await flush();
      expectPublished(filtersManager, [gridFilter]);
      await expectHasUnpublished(filtersManager, true);
    });
  });
});

describe('filters manager: cleanup', () => {
  test('stops tracking children, staging and publishing filters after cleanup', async () => {
    const { filtersManager, awaitingRequiredFilters$, setChildren, unifiedSearchFilters$ } =
      buildSetup(['control1']);
    const control = buildControl('control1', { awaiting: true });
    setChildren([control]);
    await flush();
    expect(awaitingRequiredFilters$.value).toBe(true);

    filtersManager.cleanup();
    control.appliedFilters$.next([region]);
    unifiedSearchFilters$.next([region]);
    await emit(control.awaitingRequiredFilters$, false);
    expect(awaitingRequiredFilters$.value).toBe(true);
    expect(filtersManager.internalApi.unpublishedFilters$.value.childFilters).toBeUndefined();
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

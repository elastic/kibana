/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationStart } from '@kbn/core/public';
import type { Filter, TimeRange } from '@kbn/es-query';
import type { EmbeddableApiContext } from '@kbn/presentation-publishing';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import { BehaviorSubject } from 'rxjs';
import type { CustomContentFetchContext } from '../utils/chat_integration';
import { getOpenInDiscoverAction } from './open_in_discover_action';

const phraseFilter = (key: string, value: string): Filter => ({
  meta: { key, type: 'phrase', disabled: false, negate: false },
  query: { match_phrase: { [key]: value } },
});

// The panel fetched over the time slider's hour, with only its own section's filter.
const sliceRange: TimeRange = { from: '2026-03-01T10:00:00.000Z', to: '2026-03-01T11:00:00.000Z' };
const panelContext: CustomContentFetchContext = {
  timeRange: sliceRange,
  filters: [phraseFilter('status', 'active')],
  query: { query: 'service:orders', language: 'kuery' },
  isApproximate: true,
};

// The dashboard's raw values, which the panel did not fetch with.
const createDashboard = () => {
  const state$ = new BehaviorSubject(undefined);
  const hostControl = {
    type: 'esql_control',
    uuid: 'host-control',
    serializeState: () => ({ variable_name: 'host' }),
    applySerializedState: () => undefined,
    anyStateChange$: state$,
    latestState$: state$,
  };
  return {
    timeRange$: new BehaviorSubject<TimeRange>({ from: 'now-7d', to: 'now' }),
    filters$: new BehaviorSubject([phraseFilter('status', 'active'), phraseFilter('host', 'x')]),
    query$: new BehaviorSubject({ query: '', language: 'kuery' }),
    isApproximate$: new BehaviorSubject(false),
    addNewPanel: () => undefined,
    removePanel: () => undefined,
    replacePanel: () => undefined,
    children$: new BehaviorSubject({ 'host-control': hostControl }),
  };
};

const createPanel = ({
  queries = ['FROM logs-* | WHERE host == ?host | STATS count = COUNT(*)'],
  title = 'Top hosts',
  type = 'custom_content',
}: { queries?: string[]; title?: string; type?: string } = {}) => ({
  type,
  esql$: new BehaviorSubject(queries.map((esql) => ({ esql }))),
  approximationApplied$: new BehaviorSubject(undefined),
  title$: new BehaviorSubject<string | undefined>(title),
  getFetchContext: () => panelContext,
  parentApi: createDashboard(),
});

const setUp = ({
  capabilities = { navLinks: { discover: true }, discover_v2: { show: true } },
  hasLocator = true,
}: { capabilities?: Record<string, unknown>; hasLocator?: boolean } = {}) => {
  const locator = {
    navigate: jest.fn(),
    getRedirectUrl: jest.fn(() => '/app/r?l=DISCOVER_APP_LOCATOR'),
  };
  const application = { capabilities } as unknown as ApplicationStart;
  const share = {
    url: { locators: { get: jest.fn(() => (hasLocator ? locator : undefined)) } },
  } as unknown as SharePluginStart;
  return { action: getOpenInDiscoverAction(application, share), locator };
};

const contextOf = (panel: unknown) => ({ embeddable: panel }) as EmbeddableApiContext;

const expectedParams = {
  query: {
    esql: 'FROM logs-*\n| WHERE KQL("""service:orders""") AND `status` : "active" | WHERE host == ?host | STATS count = COUNT(*)',
  },
  timeRange: sliceRange,
  esqlControls: { 'host-control': { variable_name: 'host', type: 'esql_control' } },
  esqlApproximation: true,
  tab: { id: 'new', label: 'Top hosts' },
};

describe('Explore in Discover for custom panels', () => {
  describe('isCompatible', () => {
    it('is offered for a custom panel with one query', async () => {
      const { action } = setUp();
      expect(await action.isCompatible?.(contextOf(createPanel()))).toBe(true);
    });

    it('is not offered for a panel with several queries, as Lens does for several data layers', async () => {
      const { action } = setUp();
      const panel = createPanel({ queries: ['FROM logs-*', 'FROM metrics-*'] });
      expect(await action.isCompatible?.(contextOf(panel))).toBe(false);
    });

    it('is not offered for a static panel', async () => {
      const { action } = setUp();
      expect(await action.isCompatible?.(contextOf(createPanel({ queries: [] })))).toBe(false);
    });

    it('is not offered without access to Discover', async () => {
      const { action } = setUp({
        capabilities: { navLinks: { discover: true }, discover_v2: { show: false } },
      });
      expect(await action.isCompatible?.(contextOf(createPanel()))).toBe(false);
    });

    it('is not offered when the Discover nav link is hidden', async () => {
      const { action } = setUp({
        capabilities: { navLinks: { discover: false }, discover_v2: { show: true } },
      });
      expect(await action.isCompatible?.(contextOf(createPanel()))).toBe(false);
    });

    it('is not offered when Discover has no locator', async () => {
      const { action } = setUp({ hasLocator: false });
      expect(await action.isCompatible?.(contextOf(createPanel()))).toBe(false);
    });

    it('is not offered for other panel types', async () => {
      const { action } = setUp();
      expect(await action.isCompatible?.(contextOf(createPanel({ type: 'lens' })))).toBe(false);
    });

    it('is checked again when the panel queries change', async () => {
      const { action } = setUp();
      const panel = createPanel({ queries: ['FROM logs-*', 'FROM metrics-*'] });
      const onChange = jest.fn();
      action.getCompatibilityChangesSubject?.(contextOf(panel))?.subscribe(onChange);
      onChange.mockClear();

      panel.esql$.next([{ esql: 'FROM logs-*' }]);

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(await action.isCompatible?.(contextOf(panel))).toBe(true);
    });
  });

  describe('execute', () => {
    it("opens the query in a new Discover tab with the panel's filters, range and fast mode, and the dashboard's controls", async () => {
      const { action, locator } = setUp();

      await action.execute(contextOf(createPanel()));

      expect(locator.navigate).toHaveBeenCalledWith(expectedParams);
    });

    it('opens an untitled panel in a new tab with no label', async () => {
      const { action, locator } = setUp();

      await action.execute(contextOf(createPanel({ title: '' })));

      expect(locator.navigate).toHaveBeenCalledWith(
        expect.objectContaining({ tab: { id: 'new' } })
      );
    });
  });

  it('links to the same Discover view, so it can open in a new browser tab', async () => {
    const { action, locator } = setUp();

    const href = await action.getHref?.(contextOf(createPanel()));

    expect(locator.getRedirectUrl).toHaveBeenCalledWith(expectedParams);
    expect(href).toBe('/app/r?l=DISCOVER_APP_LOCATOR');
  });
});

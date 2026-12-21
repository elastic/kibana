/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ApplicationStart } from '@kbn/core/public';
import { ActionInternal } from '@kbn/ui-actions-plugin/public';
import type { PanelDiscoverParams } from '@kbn/discover-utils';
import { BehaviorSubject } from 'rxjs';
import type { DiscoverAppLocator } from '../../../common';
import { createStartContractMock } from '../../__mocks__/start_contract';
import { OpenInDiscoverAction } from './open_in_discover_action';

const params: PanelDiscoverParams = {
  query: { esql: 'FROM logs' },
  timeRange: { from: 'now-15m', to: 'now' },
  esqlApproximation: false,
};

const createPanel = (canOpen = true, title?: string) => ({
  title$: new BehaviorSubject<string | undefined>(title),
  hideTitle$: new BehaviorSubject<boolean | undefined>(false),
  canOpenInDiscover$: new BehaviorSubject(canOpen),
  getDiscoverParams: jest.fn(async (): Promise<PanelDiscoverParams | undefined> => params),
});

const withoutDiscoverAccess = (): ApplicationStart => ({
  ...createStartContractMock(),
  capabilities: { ...createStartContractMock().capabilities, discover_v2: { show: false } },
});

describe('OpenInDiscoverAction', () => {
  const locator = {
    getRedirectUrl: jest.fn(() => 'https://discover-redirect-url'),
  } as unknown as jest.Mocked<DiscoverAppLocator>;
  const action = new OpenInDiscoverAction(createStartContractMock(), locator);

  let openSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
  });

  afterEach(() => {
    openSpy.mockRestore();
  });

  it('is compatible with a panel that can open in Discover now', async () => {
    const embeddable = createPanel(false);
    expect(action.couldBecomeCompatible({ embeddable })).toBe(true);
    expect(await action.isCompatible({ embeddable })).toBe(false);

    embeddable.canOpenInDiscover$.next(true);
    expect(await action.isCompatible({ embeddable })).toBe(true);
  });

  it('can become compatible once registered, where ui actions call it unbound', () => {
    const registered = new ActionInternal(action);
    expect(registered.couldBecomeCompatible?.({ embeddable: createPanel() })).toBe(true);
  });

  it('is not compatible with a panel that does not publish Discover params', async () => {
    const embeddable = { type: 'other' };
    expect(action.couldBecomeCompatible({ embeddable })).toBe(false);
    expect(await action.isCompatible({ embeddable })).toBe(false);
  });

  it('is not compatible without Discover access', async () => {
    const noAccessAction = new OpenInDiscoverAction(withoutDiscoverAccess(), locator);
    const embeddable = createPanel();
    expect(noAccessAction.couldBecomeCompatible({ embeddable })).toBe(false);
    expect(await noAccessAction.isCompatible({ embeddable })).toBe(false);
  });

  it('rechecks compatibility when the panel can or cannot open in Discover', () => {
    const embeddable = createPanel(false);
    const listener = jest.fn();
    action.getCompatibilityChangesSubject({ embeddable })?.subscribe(listener);
    listener.mockClear();

    embeddable.canOpenInDiscover$.next(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("links to a new Discover tab named after the panel, with the panel's params", async () => {
    const embeddable = createPanel(true, 'Top hosts');
    expect(await action.getHref({ embeddable })).toBe('https://discover-redirect-url');
    expect(locator.getRedirectUrl).toHaveBeenCalledWith({
      ...params,
      tab: { id: 'new', label: 'Top hosts' },
    });
  });

  it('opens a new Discover tab with no name for a panel with no title', async () => {
    await action.getHref({ embeddable: createPanel() });
    expect(locator.getRedirectUrl).toHaveBeenCalledWith({ ...params, tab: { id: 'new' } });
  });

  it('opens Discover in a new browser tab', async () => {
    await action.execute({ embeddable: createPanel() });
    expect(openSpy).toHaveBeenCalledWith('https://discover-redirect-url', '_blank');
  });

  it('does nothing when the panel has no params', async () => {
    const embeddable = createPanel();
    embeddable.getDiscoverParams.mockResolvedValue(undefined);
    expect(await action.getHref({ embeddable })).toBeUndefined();
    await action.execute({ embeddable });
    expect(locator.getRedirectUrl).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import type { ApplicationStart, ChromeStart } from '@kbn/core/public';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { ActiveConversation } from '@kbn/agent-builder-browser/events';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { NIGHTSHIFT_UI_PRIVILEGES } from '@kbn/nightshift-shared';
import { NIGHTSHIFT_PAGE_CONTEXT_ATTACHMENT_TYPE } from '../../../common/page_context_attachment';
import { registerPageContextAutoAttach } from './page_context_auto_attach';

describe('registerPageContextAutoAttach', () => {
  let sidebarAppId$: BehaviorSubject<string | null>;
  let currentAppId$: BehaviorSubject<string | undefined>;
  let activeConversation$: BehaviorSubject<ActiveConversation | null>;
  let addAttachment: jest.Mock;
  let removeAttachment: jest.Mock;
  let capabilities: Record<string, Record<string, boolean>>;
  let cleanup: () => void;

  beforeEach(() => {
    jest.useFakeTimers();
    sidebarAppId$ = new BehaviorSubject<string | null>('agentBuilder');
    currentAppId$ = new BehaviorSubject<string | undefined>(NIGHTSHIFT_APP_ID);
    activeConversation$ = new BehaviorSubject<ActiveConversation | null>({ id: undefined });
    addAttachment = jest.fn();
    removeAttachment = jest.fn();
    capabilities = { nightshift: { [NIGHTSHIFT_UI_PRIVILEGES.manage]: true } };

    cleanup = registerPageContextAutoAttach({
      agentBuilder: {
        addAttachment,
        removeAttachment,
        events: { ui: { activeConversation$: activeConversation$.asObservable() } },
      } as unknown as AgentBuilderPluginStart,
      application: {
        currentAppId$: currentAppId$.asObservable(),
        capabilities,
        getUrlForApp: () => 'http://kibana/app/nightshift',
      } as unknown as ApplicationStart,
      chrome: {
        sidebar: { getCurrentAppId$: () => sidebarAppId$.asObservable() },
      } as unknown as ChromeStart,
    });
  });

  afterEach(() => {
    cleanup();
    jest.useRealTimers();
  });

  it('attaches hidden page context to a new conversation on the Nightshift app', () => {
    jest.runOnlyPendingTimers();

    expect(addAttachment).toHaveBeenCalledTimes(1);
    expect(addAttachment).toHaveBeenCalledWith(
      expect.objectContaining({
        type: NIGHTSHIFT_PAGE_CONTEXT_ATTACHMENT_TYPE,
        hidden: true,
        data: { nightshiftUrl: 'http://kibana/app/nightshift' },
      })
    );
  });

  it('does not attach on other apps or existing conversations', () => {
    currentAppId$.next('discover');
    jest.runOnlyPendingTimers();
    currentAppId$.next(NIGHTSHIFT_APP_ID);
    activeConversation$.next({ id: 'existing' });
    jest.runOnlyPendingTimers();

    expect(addAttachment).not.toHaveBeenCalled();
  });

  it('uses a new draft id after the sidebar closes', () => {
    jest.runOnlyPendingTimers();
    sidebarAppId$.next(null);
    sidebarAppId$.next('agentBuilder');
    jest.runOnlyPendingTimers();

    const [first, second] = addAttachment.mock.calls.map(([{ id }]) => id);
    expect(second).not.toEqual(first);
  });

  it('removes the staged attachment when the user leaves the Nightshift app before sending', () => {
    jest.runOnlyPendingTimers();
    const [{ id }] = addAttachment.mock.calls[0];

    currentAppId$.next('discover');

    expect(removeAttachment).toHaveBeenCalledWith(id);
  });

  it('does not attach for users without the Nightshift manage privilege', () => {
    cleanup();
    capabilities.nightshift = { [NIGHTSHIFT_UI_PRIVILEGES.show]: true };
    cleanup = registerPageContextAutoAttach({
      agentBuilder: {
        addAttachment,
        removeAttachment,
        events: { ui: { activeConversation$: activeConversation$.asObservable() } },
      } as unknown as AgentBuilderPluginStart,
      application: {
        currentAppId$: currentAppId$.asObservable(),
        capabilities,
        getUrlForApp: () => 'http://kibana/app/nightshift',
      } as unknown as ApplicationStart,
      chrome: {
        sidebar: { getCurrentAppId$: () => sidebarAppId$.asObservable() },
      } as unknown as ChromeStart,
    });
    jest.runOnlyPendingTimers();

    expect(addAttachment).not.toHaveBeenCalled();
  });
});

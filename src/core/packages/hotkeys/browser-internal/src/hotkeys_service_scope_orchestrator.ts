/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { HotkeyManager } from '@tanstack/hotkeys';
import { Subscription, type Observable } from 'rxjs';
import type { HotkeyDefinition } from '@kbn/core-hotkeys-browser';

interface HotkeysServiceScopeOrchestratorStartDeps {
  currentAppId$: Observable<string | undefined>;
  manager: HotkeyManager;
}

/**
 * Orchestrates the lifecycle of the scopes that the hotkeys service supports.
 */
export class HotkeysServiceScopeOrchestrator {
  /**
   * The name of the manager's scope that is active when the current application id matches the given id
   */
  private readonly appScopeName = (appId: string) => `kibana:hotkeyScope:app:${appId}` as const;

  /**
   * The name of the manager scope for hotkeys that are always active
   */
  public readonly globalHotkeyScopeName = 'kibana:hotkeyScope:global' as const;

  /**
   * The name of the hotkey manager's scope of `context` hotkeys.
   */
  public readonly contextScopeName = 'kibana:hotkeyScope:context' as const;

  public initialize({ currentAppId$, manager }: HotkeysServiceScopeOrchestratorStartDeps) {
    const subscription = new Subscription();
    
    // Active from the start, until the orchestrator is disposed.
    const releaseGlobalScope = manager.activateScope(this.globalHotkeyScopeName);

    // When the same keys are registered in more than one scope, the manager runs only the hotkeys of
    // the scope with the highest precedence, and a scope nested in another takes precedence over it.
    // So the scopes are nested in the order of Kibana's: `global` holds `app`, which holds `context`.
    //
    // Hotkeys of an application are registered in that application's scope, which is active while
    // the application is the current one. The manager keeps the other scopes' hotkeys suspended.
    const activateScopes = (appId: string | undefined) => {
      const appScope = appId === undefined ? undefined : this.appScopeName(appId);
      const releaseAppScope =
        appScope === undefined
          ? undefined
          : manager.activateScope(appScope, { parent: this.globalHotkeyScopeName });

      const releaseContextScope = manager.activateScope(this.contextScopeName, {
        parent: appScope ?? this.globalHotkeyScopeName,
      });

      return () => {
        releaseContextScope();
        releaseAppScope?.();
      };
    };

    // This activates the context scope from the start, so `context` hotkeys work before the current app is known.
    let releaseScopes = activateScopes(undefined);

    subscription.add(
      currentAppId$.subscribe((appId) => {
        releaseScopes();
        releaseScopes = activateScopes(appId);
      })
    );

    subscription.add(() => releaseScopes());

    // Released last, so the scopes nested in it are never active without it.
    subscription.add(releaseGlobalScope);

    return subscription.unsubscribe.bind(subscription);
  }

  public scopeValueFor({ scope, appId }: Pick<HotkeyDefinition, 'scope' | 'appId'>) {
    switch (scope) {
      case 'global': {
        return this.globalHotkeyScopeName;
      }
      case 'app': {
        // Without an app, the hotkey is active everywhere, like a `global` one.
        return appId ? this.appScopeName(appId) : this.globalHotkeyScopeName;
      }
      case 'context':
      default: {
        return this.contextScopeName;
      }
    }
  }
}

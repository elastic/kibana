/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, map, type Observable } from 'rxjs';
import type { ThirdPartyHotkeyRegistration } from '@kbn/core-hotkeys-browser';

/**
 * Bookkeeping for `3p` hotkeys: shortcuts that something other than the hotkey manager listens for.
 * The manager has no part in them, so unlike native hotkeys they are not in its store, and what is
 * kept here is already the discovery projection.
 */
export class ThirdPartyRegistry {
  private readonly registrations = new BehaviorSubject<
    ReadonlyMap<string, ThirdPartyHotkeyRegistration>
  >(new Map());

  /** The registrations, in the order they were registered. */
  public readonly registrations$: Observable<ReadonlyArray<ThirdPartyHotkeyRegistration>> =
    this.registrations.pipe(map((registrations) => Array.from(registrations.values())));

  public list(): ReadonlyArray<ThirdPartyHotkeyRegistration> {
    return Array.from(this.registrations.value.values());
  }

  public get(id: string): ThirdPartyHotkeyRegistration | undefined {
    return this.registrations.value.get(id);
  }

  public set(registration: ThirdPartyHotkeyRegistration) {
    const next = new Map(this.registrations.value);
    // Delete first so a replacement also takes the later position.
    next.delete(registration.id);
    next.set(registration.id, registration);
    this.registrations.next(next);
  }

  /** Changes a registration without moving it. */
  public update(id: string, changes: Partial<Omit<ThirdPartyHotkeyRegistration, 'kind' | 'id'>>) {
    const current = this.registrations.value.get(id);
    if (current) {
      this.registrations.next(
        new Map(this.registrations.value).set(id, { ...current, ...changes })
      );
    }
  }

  public delete(id: string) {
    if (this.registrations.value.has(id)) {
      const next = new Map(this.registrations.value);
      next.delete(id);
      this.registrations.next(next);
    }
  }

  public clear() {
    if (this.registrations.value.size > 0) {
      this.registrations.next(new Map());
    }
  }
}

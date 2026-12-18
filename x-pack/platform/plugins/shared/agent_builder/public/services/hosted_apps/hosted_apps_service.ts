/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, combineLatest, map, of, switchMap, type Observable } from 'rxjs';
import type { HostedAppRegistration } from '@kbn/agent-builder-browser';

/** Top-level path segments Arc routes itself, so a hosted app cannot take one. */
const ARC_PATH_SEGMENTS: readonly string[] = [
  'agents',
  'skills',
  'plugins',
  'connectors',
  'tools',
  'conversations',
  'manage',
];

export class HostedAppsService {
  private readonly apps$ = new BehaviorSubject<readonly HostedAppRegistration[]>([]);

  register(registration: HostedAppRegistration): void {
    const { id } = registration;
    if (ARC_PATH_SEGMENTS.includes(id)) {
      throw new Error(`Hosted app id [${id}] is a path Arc routes itself`);
    }
    const apps = this.apps$.getValue();
    if (apps.some((app) => app.id === id)) {
      throw new Error(`Hosted app [${id}] is already registered`);
    }
    this.apps$.next([...apps, registration]);
  }

  getApps$(): Observable<readonly HostedAppRegistration[]> {
    return this.apps$.asObservable();
  }

  getApps(): readonly HostedAppRegistration[] {
    return this.apps$.getValue();
  }

  /** The registered apps the current user can open right now. */
  getAvailableApps$(): Observable<readonly HostedAppRegistration[]> {
    return this.apps$.pipe(
      switchMap((apps) =>
        apps.length === 0
          ? of([])
          : combineLatest(
              apps.map((app) =>
                app.isAvailable$.pipe(map((isAvailable) => (isAvailable ? [app] : [])))
              )
            )
      ),
      map((apps) => apps.flat())
    );
  }
}

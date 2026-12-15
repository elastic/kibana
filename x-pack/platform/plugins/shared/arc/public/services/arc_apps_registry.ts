/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, combineLatest, map, of, switchMap, type Observable } from 'rxjs';
import type { AppDeepLink } from '@kbn/core-application-browser';
import type {
  ArcHostedAppRegistration,
  ArcHostedAppsSource,
  ArcResidentAppRegistration,
} from '../types';

/** The apps registered with Arc: at most one resident app, and any number of hosted apps. */
export class ArcAppsRegistry implements ArcHostedAppsSource {
  private readonly hostedApps$ = new BehaviorSubject<readonly ArcHostedAppRegistration[]>([]);
  private readonly residentApp$ = new BehaviorSubject<ArcResidentAppRegistration | undefined>(
    undefined
  );

  registerResidentApp(registration: ArcResidentAppRegistration): void {
    if (this.residentApp$.getValue()) {
      throw new Error(`Arc already has a resident app, [${registration.id}] cannot register`);
    }
    const taken = this.hostedApps$
      .getValue()
      .find(({ id }) => registration.pathSegments.includes(id));
    if (taken) {
      throw new Error(`Path segment [${taken.id}] is already taken by a hosted app`);
    }
    this.residentApp$.next(registration);
  }

  registerHostedApp(registration: ArcHostedAppRegistration): void {
    const { id } = registration;
    if (this.residentApp$.getValue()?.pathSegments.includes(id)) {
      throw new Error(`Hosted app id [${id}] is a path the resident app routes itself`);
    }
    const apps = this.hostedApps$.getValue();
    if (apps.some((app) => app.id === id)) {
      throw new Error(`Hosted app [${id}] is already registered`);
    }
    this.hostedApps$.next([...apps, registration]);
  }

  getResidentApp(): ArcResidentAppRegistration | undefined {
    return this.residentApp$.getValue();
  }

  getApps$ = (): Observable<readonly ArcHostedAppRegistration[]> => this.hostedApps$.asObservable();

  getApps = (): readonly ArcHostedAppRegistration[] => this.hostedApps$.getValue();

  /** The hosted apps the current user can open right now. */
  getAvailableApps$ = (): Observable<readonly ArcHostedAppRegistration[]> =>
    this.hostedApps$.pipe(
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

  private getIsResidentAppAvailable$(): Observable<boolean> {
    return this.residentApp$.pipe(
      switchMap((residentApp) => residentApp?.isAvailable$ ?? of(false))
    );
  }

  /** Arc's own gate: it can be opened when the user can use at least one of its apps. */
  getIsAnyAppAvailable$(): Observable<boolean> {
    return combineLatest([this.getIsResidentAppAvailable$(), this.getAvailableApps$()]).pipe(
      map(([isResidentAvailable, hostedApps]) => isResidentAvailable || hostedApps.length > 0)
    );
  }

  /** Global search entries: the resident app's own, then one per available hosted app. */
  getDeepLinks$(): Observable<AppDeepLink[]> {
    const residentLinks$ = combineLatest([
      this.residentApp$,
      this.getIsResidentAppAvailable$(),
    ]).pipe(
      switchMap(([residentApp, isAvailable]) =>
        isAvailable && residentApp?.deepLinks$ ? residentApp.deepLinks$ : of<AppDeepLink[]>([])
      )
    );
    return combineLatest([residentLinks$, this.getAvailableApps$()]).pipe(
      map(([residentLinks, hostedApps]) => [
        ...residentLinks,
        // A hosted app is not a Kibana app, so this is its entry in global search.
        ...hostedApps.map(({ id, title, keywords }) => ({ id, path: `/${id}`, title, keywords })),
      ])
    );
  }
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  Action,
  History,
  Href,
  Location,
  LocationDescriptor,
  LocationDescriptorObject,
  LocationListener,
  TransitionPromptHook,
  UnregisterCallback,
} from 'history';
import { createLocation } from 'history';

/** Maps between browser locations, which may carry a secondary app, and the primary app's locations. */
export interface PrimaryLocationTranslator {
  /** With no secondary app, the history passes every call straight through. */
  isActive(): boolean;
  toPrimaryLocation(browserLocation: Location<unknown>): Location<unknown>;
  toBrowserLocation(appLocation: Location<unknown>): LocationDescriptorObject<unknown>;
}

/**
 * A `History` that exposes the primary app's URLs while the browser also carries the secondary app.
 * The router, `ScopedHistory`, and nav all see the primary URL, so secondary changes never remount the primary app.
 */
export class PrimaryHistory implements History<unknown> {
  constructor(
    private readonly browserHistory: History<unknown>,
    private readonly translator: PrimaryLocationTranslator
  ) {}

  public get length() {
    return this.browserHistory.length;
  }

  public get action() {
    return this.browserHistory.action;
  }

  public get location() {
    return this.translator.toPrimaryLocation(this.browserHistory.location);
  }

  public push = (path: LocationDescriptor<unknown>, state?: unknown) => {
    if (!this.translator.isActive()) {
      return this.browserHistory.push(path as string, state);
    }
    this.browserHistory.push(this.toBrowser(path, state));
  };

  public replace = (path: LocationDescriptor<unknown>, state?: unknown) => {
    if (!this.translator.isActive()) {
      return this.browserHistory.replace(path as string, state);
    }
    this.browserHistory.replace(this.toBrowser(path, state));
  };

  public go = (n: number) => this.browserHistory.go(n);
  public goBack = () => this.browserHistory.goBack();
  public goForward = () => this.browserHistory.goForward();

  public block = (
    prompt?: boolean | string | TransitionPromptHook<unknown>
  ): UnregisterCallback => {
    if (typeof prompt !== 'function') {
      return this.browserHistory.block(prompt);
    }
    return this.browserHistory.block((location: Location<unknown>, action: Action) =>
      prompt(this.translator.toPrimaryLocation(location), action)
    );
  };

  public listen = (listener: LocationListener<unknown>): UnregisterCallback =>
    this.browserHistory.listen((location, action) =>
      listener(this.translator.toPrimaryLocation(location), action)
    );

  /**
   * Stays in the primary app's URL space: consumers such as `kbn_url_storage` derive base paths
   * from `createHref`, so it can't carry the secondary app's trailing segment.
   */
  public createHref = (location: LocationDescriptorObject<unknown>): Href =>
    this.browserHistory.createHref(location);

  private toBrowser(path: LocationDescriptor<unknown>, state?: unknown) {
    const appLocation = createLocation(path, state, undefined, this.location);
    return this.translator.toBrowserLocation(appLocation);
  }
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  History,
  Href,
  Location,
  LocationDescriptor,
  LocationDescriptorObject,
  LocationListener,
  UnregisterCallback,
} from 'history';
import { createLocation } from 'history';

/** Maps between browser locations and the secondary app's locations. */
export interface SecondaryLocationTranslator {
  /** Returns `undefined` when the browser location has no secondary app. */
  toSecondaryLocation(browserLocation: Location<unknown>): Location<unknown> | undefined;
  secondaryToBrowserLocation(
    secondaryLocation: Location<unknown>
  ): LocationDescriptorObject<unknown>;
}

const isSameLocation = (a: Location<unknown>, b: Location<unknown>) =>
  a.pathname === b.pathname && a.search === b.search && a.state === b.state;

/**
 * A `History` over the secondary app's segment of the browser URL. Writes keep the primary app's
 * location, and listeners only hear about changes to the secondary's location.
 */
export class SecondaryHistory implements History<unknown> {
  private lastLocation: Location<unknown>;

  constructor(
    private readonly browserHistory: History<unknown>,
    private readonly translator: SecondaryLocationTranslator,
    initialLocation: Location<unknown>
  ) {
    this.lastLocation = initialLocation;
  }

  public get length() {
    return this.browserHistory.length;
  }

  public get action() {
    return this.browserHistory.action;
  }

  public get location() {
    const location = this.translator.toSecondaryLocation(this.browserHistory.location);
    if (location) this.lastLocation = location;
    return this.lastLocation;
  }

  public push = (path: LocationDescriptor<unknown>, state?: unknown) => {
    this.browserHistory.push(this.toBrowser(path, state));
  };

  public replace = (path: LocationDescriptor<unknown>, state?: unknown) => {
    this.browserHistory.replace(this.toBrowser(path, state));
  };

  public go = (n: number) => this.browserHistory.go(n);
  public goBack = () => this.browserHistory.goBack();
  public goForward = () => this.browserHistory.goForward();

  /** The primary app owns leave confirmations. */
  public block = (): UnregisterCallback => () => {};

  public listen = (listener: LocationListener<unknown>): UnregisterCallback => {
    let last = this.location;
    return this.browserHistory.listen((browserLocation, action) => {
      const location = this.translator.toSecondaryLocation(browserLocation);
      if (!location || isSameLocation(location, last)) return;
      last = location;
      listener(location, action);
    });
  };

  /** Stays in the secondary app's URL space, without the primary app's path or hash. */
  public createHref = (location: LocationDescriptorObject<unknown>): Href =>
    this.browserHistory.createHref(location);

  private toBrowser(path: LocationDescriptor<unknown>, state?: unknown) {
    const location = createLocation(path, state, undefined, this.location);
    return this.translator.secondaryToBrowserLocation(location);
  }
}

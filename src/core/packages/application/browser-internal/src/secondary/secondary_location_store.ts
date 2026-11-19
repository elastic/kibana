/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { UrlParts } from './secondary_url';

const LAST_LOCATION_KEY = 'kbn.secondaryApp.lastLocation';
const OWN_ENTRIES_KEY = 'kbn.secondaryApp.ownEntries';
const MAX_OWN_ENTRIES = 200;

/**
 * Per-tab record of the secondary app's last location, and of the history entries core wrote.
 * Entries core didn't write were made by code that bypassed core's history.
 */
export class SecondaryLocationStore {
  private readonly ownEntries: string[];

  constructor(private readonly storage: Storage = window.sessionStorage) {
    this.ownEntries = this.read<string[]>(OWN_ENTRIES_KEY) ?? [];
  }

  public getLastLocation(): UrlParts | undefined {
    return this.read<UrlParts>(LAST_LOCATION_KEY);
  }

  public setLastLocation(location: UrlParts) {
    this.write(LAST_LOCATION_KEY, location);
  }

  public isOwnEntry(key: string | undefined) {
    return key !== undefined && this.ownEntries.includes(key);
  }

  public addOwnEntry(key: string | undefined) {
    if (key === undefined || this.ownEntries.includes(key)) return;
    this.ownEntries.push(key);
    this.ownEntries.splice(0, this.ownEntries.length - MAX_OWN_ENTRIES);
    this.write(OWN_ENTRIES_KEY, this.ownEntries);
  }

  private read<T>(key: string): T | undefined {
    try {
      return JSON.parse(this.storage.getItem(key) ?? 'null') ?? undefined;
    } catch {
      return undefined;
    }
  }

  private write(key: string, value: unknown) {
    try {
      this.storage.setItem(key, JSON.stringify(value));
    } catch {
      // Storage can be full or unavailable; the URL stays the source of truth.
    }
  }
}

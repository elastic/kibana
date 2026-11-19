/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimaryAppInfo } from '@kbn/core-application-browser';
import type { AppLocation } from './open_app_location';

const storageKey = (conversationId: string) =>
  `agentBuilder.secondary.lastLocation.${conversationId}`;

/** The primary app's location relative to the app. */
export const toAppLocation = ({ appId, path }: PrimaryAppInfo): AppLocation | undefined => {
  if (!appId) return undefined;
  const appPath = path.slice(`/app/${appId}`.length);
  return { appId, ...(appPath ? { path: appPath } : {}) };
};

const serialize = (location?: AppLocation) =>
  location ? `${location.appId}${location.path ?? ''}` : '';

/**
 * Remembers where the primary app was for each conversation, and decides when to offer
 * returning there.
 *
 * Opening a conversation whose last location differs from the current one raises an offer.
 * While it's open, nothing is recorded, so opening a conversation never overwrites where it
 * left off. Apps rewrite their own URL as they load, so only moving to another app, or
 * dismissing, ends the offer.
 */
export class LastLocationTracker {
  private conversationId?: string;
  private offer?: AppLocation;
  private offerBaselineAppId?: string;

  constructor(private readonly storage: Storage = window.localStorage) {}

  /** Returns a location to offer returning to, if any. */
  public enterConversation(conversationId: string | undefined, current?: AppLocation) {
    this.conversationId = conversationId;
    this.offer = undefined;
    if (!conversationId) return undefined;

    const stored = this.read(conversationId);
    if (stored && serialize(stored) !== serialize(current)) {
      this.offer = stored;
      this.offerBaselineAppId = current?.appId;
    } else if (current) {
      this.write(conversationId, current);
    }
    return this.offer;
  }

  /** Records `location` for the current conversation; returns whether an offer is still open. */
  public locationChanged(location?: AppLocation) {
    if (!this.conversationId || !location) return this.offer !== undefined;
    if (this.offer && location.appId === this.offerBaselineAppId) return true;
    this.offer = undefined;
    this.write(this.conversationId, location);
    return false;
  }

  /** Declines the offer, recording `current` as where the conversation now is. */
  public dismiss(current?: AppLocation) {
    this.offer = undefined;
    if (this.conversationId && current) this.write(this.conversationId, current);
  }

  private read(conversationId: string): AppLocation | undefined {
    try {
      const value = JSON.parse(this.storage.getItem(storageKey(conversationId)) ?? 'null');
      return typeof value?.appId === 'string' ? value : undefined;
    } catch {
      return undefined;
    }
  }

  private write(conversationId: string, location: AppLocation) {
    this.storage.setItem(storageKey(conversationId), JSON.stringify(location));
  }
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LastLocationTracker, toAppLocation } from './last_location_tracker';

const discover = { appId: 'discover', path: "#/?_a=(query:(esql:'FROM a'))" };
const dashboards = { appId: 'dashboards', path: '#/view/1' };

describe('toAppLocation', () => {
  it("makes the primary app's path relative to the app", () => {
    expect(toAppLocation({ appId: 'discover', path: '/app/discover#/view/1' })).toEqual({
      appId: 'discover',
      path: '#/view/1',
    });
    expect(toAppLocation({ appId: 'discover', path: '/app/discover' })).toEqual({
      appId: 'discover',
    });
    expect(toAppLocation({ path: '/' })).toBeUndefined();
  });
});

describe('LastLocationTracker', () => {
  beforeEach(() => window.localStorage.clear());

  it('records where a conversation is and offers it back when reopened elsewhere', () => {
    const tracker = new LastLocationTracker();
    expect(tracker.enterConversation('c1', dashboards)).toBeUndefined();
    tracker.locationChanged(discover);

    const reopened = new LastLocationTracker();
    expect(reopened.enterConversation('c1', dashboards)).toEqual(discover);
  });

  it('does not offer the location the user is already at', () => {
    new LastLocationTracker().enterConversation('c1', discover);
    expect(new LastLocationTracker().enterConversation('c1', discover)).toBeUndefined();
  });

  it("keeps the offer, and the conversation's last location, while the app rewrites its URL", () => {
    new LastLocationTracker().enterConversation('c1', discover);
    const tracker = new LastLocationTracker();
    tracker.enterConversation('c1', dashboards);

    expect(tracker.locationChanged({ appId: 'dashboards', path: '#/view/1?_g=(t:1)' })).toBe(true);
    expect(new LastLocationTracker().enterConversation('c1', dashboards)).toEqual(discover);
  });

  it('ends the offer and records the new location when the user moves to another app', () => {
    new LastLocationTracker().enterConversation('c1', discover);
    const tracker = new LastLocationTracker();
    tracker.enterConversation('c1', dashboards);

    const lens = { appId: 'lens', path: '#/edit/1' };
    expect(tracker.locationChanged(lens)).toBe(false);
    expect(new LastLocationTracker().enterConversation('c1', discover)).toEqual(lens);
  });

  it('records the current location when the offer is dismissed', () => {
    new LastLocationTracker().enterConversation('c1', discover);
    const tracker = new LastLocationTracker();
    tracker.enterConversation('c1', dashboards);
    tracker.dismiss(dashboards);
    expect(new LastLocationTracker().enterConversation('c1', dashboards)).toBeUndefined();
  });

  it('records nothing without a conversation', () => {
    const tracker = new LastLocationTracker();
    tracker.enterConversation(undefined, discover);
    tracker.locationChanged(dashboards);
    expect(window.localStorage.length).toBe(0);
  });
});

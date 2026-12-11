/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loadRrweb } from './load_rrweb';
import { createRrwebSessionFactory } from './replayer_session';
import type { ReplayerSessionFactory } from './types';
import { loadFixtureEvents } from '../test_helpers/load_fixture';
import { toReplayEvent } from '../test_helpers/replay_events';
import {
  installIframeSandboxProperty,
  silenceJsdomScrollErrors,
} from '../test_helpers/jsdom_rrweb';
import { describeReplayerSessionContract } from './session_contract';

const events = loadFixtureEvents('checkout_flow');
const last = events[events.length - 1];

let factory: ReplayerSessionFactory;

beforeAll(async () => {
  installIframeSandboxProperty();
  silenceJsdomScrollErrors();
  factory = createRrwebSessionFactory(await loadRrweb());
});

afterAll(() => {
  jest.restoreAllMocks();
});

describeReplayerSessionContract('rrweb', () => factory, {
  events,
  laterEvent: { ...last, timestamp: last.timestamp + 60_000 },
  viewport: { width: 1000, height: 640 },
});

describe('rrweb replayer session', () => {
  const create = () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const session = factory({
      root,
      initialEvents: events,
      speed: 1,
      callbacks: { onFinish: jest.fn(), onViewportChange: jest.fn() },
    });
    return { root, session };
  };

  it('keeps rrweb default sandbox, which runs no script', () => {
    const { root, session } = create();
    session.pause(0);

    expect(root.querySelector('iframe')?.getAttribute('sandbox')).toBe('allow-same-origin');
    session.destroy();
  });

  it('shows a hatched pattern behind canvases through an injected style rule', async () => {
    const { root, session } = create();
    session.pause(0);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const styleSheets = Array.from(
      root.querySelector('iframe')?.contentDocument?.styleSheets ?? []
    );
    const rules = styleSheets
      .flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText))
      .join('\n');

    expect(rules).toContain('repeating-linear-gradient');
    session.destroy();
  });

  it('reports caption annotations in playback order and a cleared caption as undefined', () => {
    const captions: Array<string | undefined> = [];
    const root = document.createElement('div');
    document.body.appendChild(root);
    const annotationAt = (offset: number, data: unknown) =>
      toReplayEvent({ type: 8, timestamp: events[0].timestamp + offset, data });
    const withCaptions = [
      ...events,
      annotationAt(100, { type: 'caption', text: 'Payment API returned 502' }),
      annotationAt(200, { type: 'timelineMarker', text: 'ignored here' }),
      annotationAt(300, { type: 'caption', text: null }),
    ].sort((a, b) => a.timestamp - b.timestamp);
    const session = factory({
      root,
      initialEvents: withCaptions,
      speed: 1,
      callbacks: {
        onFinish: jest.fn(),
        onViewportChange: jest.fn(),
        onCaption: (text) => captions.push(text),
      },
    });

    session.pause(250);

    expect(captions).toEqual(['Payment API returned 502']);
    session.pause(400);
    expect(captions).toEqual(['Payment API returned 502', undefined]);
    session.destroy();
  });
});

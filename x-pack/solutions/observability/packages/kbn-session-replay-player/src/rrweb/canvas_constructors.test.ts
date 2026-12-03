/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createEventUrlNeutralizer } from '../model/url_policy';
import { T0, toReplayEvent } from '../test_helpers/replay_events';
import { loadRrweb } from './load_rrweb';

/**
 * rrweb's canvas replay builds some arguments with `new window[rr_type](...args)`. This runs the
 * real function on a hostile event to show that, after the URL policy, the recording cannot make
 * the page construct anything it names.
 */
describe('canvas replay with hostile constructor arguments', () => {
  const NAMES = ['WebSocket', 'EventSource', 'Audio'];
  const constructed: string[] = [];
  const originals = new Map<string, unknown>();

  beforeEach(() => {
    constructed.length = 0;
    const globals = window as unknown as Record<string, unknown>;
    NAMES.forEach((name) => {
      originals.set(name, globals[name]);
      globals[name] = function Recorder(this: unknown, ...args: unknown[]) {
        constructed.push(`${name}(${String(args[0])})`);
      };
    });
    jest
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(
        () => ({ drawImage: () => undefined }) as unknown as CanvasRenderingContext2D
      );
  });

  afterEach(() => {
    const globals = window as unknown as Record<string, unknown>;
    originals.forEach((value, name) => {
      globals[name] = value;
    });
    jest.restoreAllMocks();
  });

  const hostileEvent = () =>
    toReplayEvent({
      type: 3,
      timestamp: T0,
      data: {
        source: 9,
        id: 1,
        type: 0,
        property: 'drawImage',
        args: NAMES.map((name) => ({ rr_type: name, args: ['https://evil.example/x'] })),
      },
    });

  const replay = async (event: ReturnType<typeof hostileEvent>) => {
    const { canvasMutation } = await loadRrweb();
    if (event.type !== 3 || event.data.source !== 9) {
      throw new Error('Not a canvas event');
    }
    await canvasMutation({
      event,
      mutation: event.data,
      target: document.createElement('canvas'),
      imageMap: new Map(),
      canvasEventMap: new Map(),
      errorHandler: () => undefined,
    });
  };

  it('constructs what the recording names when nothing intervenes (rrweb alone)', async () => {
    await replay(hostileEvent());

    expect(constructed).toHaveLength(NAMES.length);
  });

  it('constructs nothing once the event has been through the URL policy', async () => {
    await replay(createEventUrlNeutralizer({})(hostileEvent()));

    expect(constructed).toEqual([]);
  });
});

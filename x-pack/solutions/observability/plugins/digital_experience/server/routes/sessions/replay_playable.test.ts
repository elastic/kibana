/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonObject } from '@kbn/utility-types';
import { followSegment } from './replay_playable';
import type { PlayingSegment } from './replay_playable';

const event = (type: number): JsonObject => ({ type, timestamp: 1_000 });

/** Reads events as the reader of a recording does, one after the other. */
const play = (
  steps: Array<[segmentId: string, type: number]>,
  from?: PlayingSegment
): { kept: number[]; playing: PlayingSegment } => {
  let playing = from;
  const kept: number[] = [];
  for (const [segmentId, type] of steps) {
    const followed = followSegment(playing, segmentId, event(type));
    playing = followed.playing;
    if (followed.keep) {
      kept.push(type);
    }
  }
  return { kept, playing };
};

describe('followSegment', () => {
  it('plays every event of a segment from its first full snapshot', () => {
    expect(
      play([
        ['a', 4],
        ['a', 2],
        ['a', 3],
        ['a', 2],
        ['a', 3],
        ['a', 6],
      ])
    ).toEqual({ kept: [4, 2, 3, 2, 3, 6], playing: 'a' });
  });

  it('keeps what frames the page ahead of the first snapshot, and nothing else', () => {
    expect(
      play([
        ['a', 0],
        ['a', 1],
        ['a', 3],
        ['a', 5],
        ['a', 6],
        ['a', 7],
        ['a', 4],
        ['a', 2],
      ])
    ).toEqual({ kept: [0, 1, 4, 2], playing: 'a' });
  });

  it('plays a segment that lost its first snapshot from its next one', () => {
    expect(
      play([
        ['a', 3],
        ['a', 3],
        ['a', 4],
        ['a', 2],
        ['a', 3],
      ])
    ).toEqual({ kept: [4, 2, 3], playing: 'a' });
  });

  it('plays nothing of a segment with no snapshot', () => {
    expect(
      play([
        ['a', 4],
        ['a', 3],
        ['a', 3],
      ])
    ).toEqual({ kept: [4], playing: undefined });
  });

  it('waits for the first snapshot of each segment', () => {
    expect(
      play([
        ['a', 2],
        ['a', 3],
        ['b', 3],
        ['b', 4],
        ['b', 2],
        ['b', 3],
      ])
    ).toEqual({ kept: [2, 3, 4, 2, 3], playing: 'b' });
  });

  it('continues the segment a previous page was playing', () => {
    expect(play([['a', 3]], 'a')).toEqual({ kept: [3], playing: 'a' });
    expect(play([['a', 3]], 'b')).toEqual({ kept: [], playing: 'b' });
  });

  it('does not keep an event with no type, ahead of a snapshot', () => {
    expect(followSegment(undefined, 'a', {})).toEqual({ keep: false, playing: undefined });
  });
});

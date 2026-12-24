/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createSeededRandom } from '../../utils/seeded_random';
import {
  ANDROID_REPLAY_FORMAT_MP4_H264,
  ANDROID_REPLAY_INDEX,
  ANDROID_REPLAY_SCOPE_NAME,
  ANDROID_REPLAY_VIDEO_EVENT_TYPE,
  EdotAndroidClient,
} from '../edot_android_client';
import { EdotIosClient, IOS_REPLAY_SCOPE_NAME } from '../edot_ios_client';
import { edotReactNative } from '..';
import {
  getDefaultAndroidVideoSample,
  replayAndroidSession,
  replayMobileSession,
  splitUtf8Chunks,
} from './edot_android_replay';

const T0 = Date.parse('2026-10-16T12:00:00.000Z');

const createClient = (sessionId = '11111111-2222-4333-8444-555555555555'): EdotAndroidClient => {
  const app = edotReactNative.app({
    serviceName: 'trailmap-android',
    serviceVersion: '4.2.0',
    appId: 'com.example.trailmap',
    buildNumber: 420,
    environment: 'test',
    native: true,
  });
  const client = app.client(edotReactNative.deviceProfiles.pixel8Android15, {
    installationId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    sessionId,
    network: { type: 'wifi' },
  });
  if (!(client instanceof EdotAndroidClient)) {
    throw new Error('Expected EdotAndroidClient');
  }
  return client;
};

describe('replayAndroidSession', () => {
  it('emits PR #1017 elastic.replay.start and sequential mp4/h264 elastic.replay.event records', () => {
    const client = createClient();
    const records = replayAndroidSession({
      client,
      start: T0,
      end: T0 + 35_000,
      trigger: 'sampled',
      random: createSeededRandom('android-b2-test'),
      screens: [
        { timestamp: T0, name: 'Explore' },
        { timestamp: T0 + 18_000, name: 'TrailDetail' },
      ],
    });
    const docs = records.flatMap((record) => record.serialize());

    // 1 start record + 3 clips: [0..15s], [15..30s], [30..35s]
    expect(docs).toHaveLength(4);
    for (const doc of docs) {
      expect(doc._index).toBe(ANDROID_REPLAY_INDEX);
      expect(doc.scope?.name).toBe(ANDROID_REPLAY_SCOPE_NAME);
      expect(doc.attributes?.['session.id']).toBe('11111111-2222-4333-8444-555555555555');
      expect(doc.attributes?.['elastic.replay.format']).toBe(ANDROID_REPLAY_FORMAT_MP4_H264);
      expect(doc.attributes?.['browser.tab.id']).toBeUndefined();
      expect(doc.resource?.attributes?.['service.name']).toBe('trailmap-android');
      expect(doc.resource?.attributes?.['os.name']).toBe('Android');
    }

    const [startDoc, ...eventDocs] = docs;
    expect(startDoc.event_name).toBe('elastic.replay.start');
    expect(startDoc['@timestamp']).toBe(T0);
    expect(startDoc.attributes?.['elastic.replay.trigger']).toBe('sampled');
    expect(startDoc.attributes?.['screen.name']).toBe('Explore');
    const segmentId = startDoc.attributes?.['elastic.replay.segment.id'];
    expect(typeof segmentId).toBe('string');

    expect(eventDocs.map((d) => d.attributes?.['elastic.replay.sequence'])).toEqual([0, 1, 2]);
    expect(eventDocs.map((d) => d['@timestamp'])).toEqual([T0, T0 + 15_000, T0 + 30_000]);
    expect(eventDocs.map((d) => d.attributes?.['screen.name'])).toEqual([
      'Explore',
      'TrailDetail',
      'TrailDetail',
    ]);

    for (const [index, doc] of eventDocs.entries()) {
      expect(doc.event_name).toBe('elastic.replay.event');
      expect(doc.attributes?.['elastic.replay.segment.id']).toBe(segmentId);
      expect(doc.attributes?.['elastic.replay.event.type']).toBe(ANDROID_REPLAY_VIDEO_EVENT_TYPE);
      expect(doc.attributes?.['elastic.replay.chunk.index']).toBeUndefined();
      expect(doc.attributes?.['elastic.replay.chunk.count']).toBeUndefined();
      expect(doc.attributes?.['elastic.replay.packed']).toBeUndefined();

      const envelope = JSON.parse(String(doc.body?.text));
      expect(envelope).toMatchObject({
        type: 5,
        timestamp: T0 + index * 15_000,
        data: {
          tag: 'video',
          payload: {
            mime: 'video/mp4',
            codecs: 'avc1.42E01E',
            width: 540,
            height: 1200,
            startTimestamp: T0 + index * 15_000,
            endTimestamp: Math.min(T0 + (index + 1) * 15_000, T0 + 35_000),
            frameCount: 7,
          },
        },
      });
      const mp4Bytes = Buffer.from(envelope.data.payload.data, 'base64');
      expect(mp4Bytes.subarray(4, 8).toString('ascii')).toBe('ftyp');
    }
  });

  it('splits large video envelopes into UTF-8 chunks with chunk.index and chunk.count', () => {
    const client = createClient();
    const sample = getDefaultAndroidVideoSample();
    const records = replayAndroidSession({
      client,
      start: T0,
      end: T0 + 10_000,
      trigger: 'error',
      random: createSeededRandom('chunked-b2'),
      maxChunkBytes: 30_000,
      sampleVideo: sample,
    });
    const docs = records.flatMap((record) => record.serialize());
    const eventDocs = docs.filter((doc) => doc.event_name === 'elastic.replay.event');

    expect(eventDocs.length).toBeGreaterThan(2);
    expect(eventDocs.every((d) => d.attributes?.['elastic.replay.sequence'] === 0)).toBe(true);
    expect(eventDocs.map((d) => d.attributes?.['elastic.replay.chunk.index'])).toEqual(
      eventDocs.map((_, i) => i)
    );
    expect(
      eventDocs.every((d) => d.attributes?.['elastic.replay.chunk.count'] === eventDocs.length)
    ).toBe(true);
    for (const doc of eventDocs) {
      expect(Buffer.byteLength(String(doc.body?.text), 'utf8')).toBeLessThanOrEqual(30_000);
    }

    const reassembled = JSON.parse(eventDocs.map((d) => String(d.body?.text)).join(''));
    expect(reassembled.data.payload.data).toBe(sample.data);
  });

  it('never splits multi-byte UTF-8 characters across chunk boundaries', () => {
    const input = 'a😀b😀c';
    const chunks = splitUtf8Chunks(input, 5);
    expect(chunks.join('')).toBe(input);
    for (const chunk of chunks) {
      expect(Buffer.byteLength(chunk, 'utf8')).toBeLessThanOrEqual(5);
    }
  });

  it('emits iOS replay records with uppercase session/segment IDs and iOS scope', () => {
    const app = edotReactNative.app({
      serviceName: 'ride-ios',
      serviceVersion: '3.1.0',
      appId: 'com.example.ride',
      buildNumber: 310,
      environment: 'test',
      native: true,
    });
    const sessionId = '11111111-2222-4333-8444-5555555555aa';
    const client = app.client(edotReactNative.deviceProfiles.iphone15ProIos18, {
      installationId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      deviceId: 'dddddddd-1111-4222-8333-eeeeeeeeeeee',
      sessionId,
      network: { type: 'wifi' },
    });
    if (!(client instanceof EdotIosClient)) {
      throw new Error('Expected EdotIosClient');
    }

    const records = replayMobileSession({
      client,
      start: T0,
      end: T0 + 20_000,
      trigger: 'error',
      random: createSeededRandom('ios-b2-test'),
      screens: [{ timestamp: T0, name: 'RideMap' }],
    });
    const docs = records.flatMap((record) => record.serialize());

    expect(docs).toHaveLength(3); // 1 start + 2 clips
    for (const doc of docs) {
      expect(doc._index).toBe(ANDROID_REPLAY_INDEX);
      expect(doc.scope?.name).toBe(IOS_REPLAY_SCOPE_NAME);
      expect(doc.attributes?.['session.id']).toBe(sessionId.toUpperCase());
      expect(doc.attributes?.['elastic.replay.format']).toBe(ANDROID_REPLAY_FORMAT_MP4_H264);
      expect(doc.resource?.attributes?.['os.name']).toBe('iOS');
      expect(doc.resource?.attributes?.['device.id']).toBe('DDDDDDDD-1111-4222-8333-EEEEEEEEEEEE');
      const segId = String(doc.attributes?.['elastic.replay.segment.id']);
      expect(segId).toBe(segId.toUpperCase());
    }
  });

  it('supports React Native apps on both Android and iOS sharing session IDs with native replay', () => {
    const rnApp = edotReactNative.app({
      serviceName: 'shop-mobile',
      serviceVersion: '2.4.0',
      appId: 'com.example.shop',
      buildNumber: 240,
      environment: 'test',
      native: false,
    });
    const androidClient = rnApp.client(edotReactNative.deviceProfiles.pixel8Android15, {
      installationId: 'aaaaaaaa-bbbb-4ccc-8ddd-111111111111',
      sessionId: '11111111-aaaa-4bbb-8ccc-222222222222',
      network: { type: 'wifi' },
    });
    const iosClient = rnApp.client(edotReactNative.deviceProfiles.iphone15ProIos18, {
      installationId: 'aaaaaaaa-bbbb-4ccc-8ddd-222222222222',
      sessionId: '22222222-aaaa-4bbb-8ccc-333333333333',
      network: { type: 'cell', subtype: 'LTE' },
    });

    const androidDocs = edotReactNative
      .replay({
        client: androidClient,
        start: T0,
        end: T0 + 15_000,
        trigger: 'sampled',
        random: createSeededRandom('rn-android'),
      })
      .flatMap((r) => r.serialize());
    const iosDocs = edotReactNative
      .replay({
        client: iosClient,
        start: T0,
        end: T0 + 15_000,
        trigger: 'error',
        random: createSeededRandom('rn-ios'),
      })
      .flatMap((r) => r.serialize());

    expect(androidDocs[0].scope?.name).toBe(ANDROID_REPLAY_SCOPE_NAME);
    expect(androidDocs[0].attributes?.['session.id']).toBe('11111111-aaaa-4bbb-8ccc-222222222222');
    expect(androidDocs[0].resource?.attributes?.['service.name']).toBe('shop-mobile');

    expect(iosDocs[0].scope?.name).toBe(IOS_REPLAY_SCOPE_NAME);
    expect(iosDocs[0].attributes?.['session.id']).toBe('22222222-AAAA-4BBB-8CCC-333333333333');
    expect(iosDocs[0].resource?.attributes?.['service.name']).toBe('shop-mobile');
  });
});

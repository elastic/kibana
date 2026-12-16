/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { buildInitialPipeline } from '../agents/formats';

// Sanitized IBM RACF events (LEEF 1.0, syslog prefix, space-separated attributes).
const RACF_SAMPLES = [
  "Dec 29 09:17:10 foobar.acme.net LEEF:1.0|IBM|RACF|2.5|80 7.0|devTimeFormat=yyyy-MM-dd'T'HH:mm:ss.SSSZ devTime=2024-12-29T09:17:10.060+0000 usrName=BAZ name=PROD JOB SCHEDULER usrPriv=operations grpspec job=FOOBAR intent=ALTER allow=ALTER class=DATASET prof=ABC.* res=ABC.DEFG4.HIJKLM.NOP.QRST1 vol=*BLANK dsn=ABC.DEFG4.HIJKLM.NOP.QRST1 poe=INTRDR auth=Normal desc=Success reason=Class sum=BAZ RACF DEFINE success: define DATASET ABC.DEFG4.HIJKLM.NOP.QRST1",
  "Jan  6 16:52:59 foobar.acme.net LEEF:1.0|IBM|RACF|2.5|80 2.0|devTimeFormat=yyyy-MM-dd'T'HH:mm:ss.SSSZ devTime=2025-01-06T16:52:58.200+0000 usrName=BAZ name=DOE, JANE job=MVSJ  6 Jan 2025 05:34:00.60 BAZ    intent=READ allow=READ class=SDSF prof=ISFCMD.DSP.** res=ISFCMD.DSP.ACTIVE.JES2 owner=RESOURCE terminal=MYTERM poe=LU MYTERM auth=Normal desc=Success reason=User sum=BAZ RACF ACCESS success: (READ,READ) on ABC.DEFG4.HIJKLM.NOP.QRST1",
  "Jan  6 16:52:34 foobar.acme.net LEEF:1.0|IBM|RACF|2.5|80 5.0|devTimeFormat=yyyy-MM-dd'T'HH:mm:ss.SSSZ devTime=2025-01-06T09:52:32.830-0600 usrName=BAZ name=PRODUCTION JOB USER job=BATD  6 Jan 2025 09:43:58.64 P000A000 intent=ALTER allow=ALTER class=DATASET prof=ABC.* res=ABC.DEFG4.HIJKLM.NOP.QRST1 vol=*SMS* dsn=ABC.DEFG4.HIJKLM.NOP.QRST1 owner=BAZ box=HTC-00-000000000000-XXX poe=INTRDR auth=Normal desc=Success reason=Class sum=BAZ RACF DELETE success: delete DATASET ABC.DEFG4.HIJKLM.NOP.QRST1",
  "Jan  6 16:52:57 foobar.acme.net LEEF:1.0|IBM|RACF|2.5|80 39.0|devTimeFormat=yyyy-MM-dd'T'HH:mm:ss.SSSZ devTime=2025-01-06T16:52:57.640+0000 usrName=BAZ name=TCP TLS STC usrPriv=superuser job=MVS9  6 Jan 2025 16:52:57.59 BAZ6  sum=BAZ RACF TERMOEDP success: uid 1000001 (SVC1). gid 2000001 (GRP1). poe= auth=Normal desc=Success reason=Class function=undub_exit",
  "Jan  6 16:52:57 foobar.acme.net LEEF:1.0|IBM|RACF|2.5|80 50.0|devTimeFormat=yyyy-MM-dd'T'HH:mm:ss.SSSZ devTime=2025-01-06T16:52:57.470+0000 usrName=BAZ name=BAZ job=MVS9  6 Jan 2025 16:52:57.41 BAZ5  sum=QUX RACF SETEUID success: Unchanged Real uid  1000001 (SVC1). Unchanged Effective uid  1000001 (SVC1). Unchanged Saved uid  1000001 (BAZ). terminal=MYTERM src=10.1.1.7 poe=LU MYTERM auth=Superuser desc=Success reason=Class function=seteuid nUID=-111111 (undef)",
];

type Doc = Record<string, unknown>;

const get = (doc: Doc, path: string): unknown =>
  path.split('.').reduce<unknown>((value, key) => (value as Doc | undefined)?.[key], doc);

describe('seeded LEEF pipeline', () => {
  let esServer: TestElasticsearchUtils;
  let client: ElasticsearchClient;

  beforeAll(async () => {
    const { startES } = createTestServers({ adjustTimeout: (t: number) => jest.setTimeout(t) });
    esServer = await startES();
    client = esServer.es.getClient();
  });

  afterAll(async () => {
    await esServer?.stop();
  });

  const simulate = async (samples: string[]): Promise<Doc[]> => {
    const { pipeline } = buildInitialPipeline(samples);
    const { docs } = await client.ingest.simulate({
      pipeline,
      docs: samples.map((message) => ({ _source: { message } })),
    });
    return docs.map((doc) => (doc.doc?._source ?? {}) as Doc);
  };

  it('parses the header and attributes of space-separated LEEF 1.0 with a syslog prefix', async () => {
    const docs = await simulate(RACF_SAMPLES);
    expect(docs.map((doc) => get(doc, 'error.message'))).toEqual(RACF_SAMPLES.map(() => undefined));
    for (const doc of docs) {
      expect(get(doc, 'observer')).toEqual({ vendor: 'IBM', product: 'RACF', version: '2.5' });
    }
    const [first, second] = docs;
    expect(get(first, 'event.code')).toBe('80 7.0');
    expect(get(first, '_tmp.leef.syslog_header')).toBe('Dec 29 09:17:10 foobar.acme.net');
    expect(get(first, '_tmp.leef.attributes.usrName')).toBe('BAZ');
    expect(get(first, '_tmp.leef.attributes.name')).toBe('PROD JOB SCHEDULER');
    expect(get(second, '_tmp.leef.attributes.name')).toBe('DOE, JANE');
  });

  it('parses LEEF 2.0 with a caret or hex delimiter field', async () => {
    const docs = await simulate([
      'LEEF:2.0|Lancope|StealthWatch|1.0|41|^|src=10.0.1.8^dst=10.0.0.5^msg=a b',
      'LEEF:2.0|Lancope|StealthWatch|1.0|42|x5E|src=10.0.1.9^dst=10.0.0.6',
    ]);
    expect(docs.map((doc) => get(doc, 'error.message'))).toEqual([undefined, undefined]);
    expect(get(docs[0], '_tmp.leef.attributes')).toEqual({
      src: '10.0.1.8',
      dst: '10.0.0.5',
      msg: 'a b',
    });
    expect(get(docs[1], 'event.code')).toBe('42');
    expect(get(docs[1], '_tmp.leef.attributes.dst')).toBe('10.0.0.6');
  });

  it('keeps free-text events instead of failing them', async () => {
    const [doc] = await simulate(['LEEF:1.0|V|P|1|E|free text', 'LEEF:1.0|V|P|1|E|src=1\tdst=2']);
    expect(get(doc, 'error.message')).toBeUndefined();
    expect(get(doc, 'event.code')).toBe('E');
    expect(get(doc, '_tmp.leef.attributes')).toBeUndefined();
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { isRecord } from '../../lib/is_record';
import {
  communityOf,
  compactSandboxTask,
  hasNoRecords,
  hashType,
  idOf,
  listOf,
  pageOf,
  send,
  withoutUploadUrl,
} from './client';

describe('client helpers', () => {
  it('keeps the object check of the former local helper (isRecord)', () => {
    const legacy = (value: unknown) =>
      typeof value === 'object' && value !== null && !Array.isArray(value);
    const samples: Array<[unknown, boolean]> = [
      [{ a: 1 }, true],
      [{}, true],
      [[], false],
      [null, false],
      [undefined, false],
      ['text', false],
      [1, false],
      [Buffer.from('x'), true],
      [new Uint8Array(1), true],
      [new ArrayBuffer(1), true],
      [new Date(0), true],
    ];
    for (const [value, expected] of samples) {
      expect(isRecord(value)).toBe(expected);
      expect(isRecord(value)).toBe(legacy(value));
    }
  });

  it('returns a vendor id only as a digit string', () => {
    expect([idOf({ id: '12' }), idOf({ id: 12 }), idOf('7')]).toEqual(['12', '12', '7']);
    expect([idOf({ id: 2 ** 60 }), idOf({ id: '../1' }), idOf(null)]).toEqual([null, null, null]);
  });

  it('reads has_more and the offset of a page', () => {
    expect(pageOf({ has_more: true, offset: 42 })).toEqual({ hasMore: true, offset: '42' });
    expect(pageOf({ result: [] })).toEqual({ hasMore: false, offset: null });
  });

  it('derives the hash type from the length and the community from input, then config', () => {
    expect(['a'.repeat(32), 'a'.repeat(40), 'a'.repeat(64)].map(hashType)).toEqual([
      'md5',
      'sha1',
      'sha256',
    ]);
    const ctx = (config?: Record<string, unknown>) => ({ config }) as unknown as ActionContext;
    expect(communityOf(ctx({ community: 'private' }))).toBe('private');
    expect(communityOf(ctx({ community: 'private' }), 'default')).toBe('default');
    expect(communityOf(ctx())).toBe('default');
  });

  it('drops the upload link from a vendor object', () => {
    expect(withoutUploadUrl({ id: '1', upload_url: 'https://s3/x' })).toEqual({ id: '1' });
    expect(withoutUploadUrl(null)).toBeNull();
  });

  it('reads an empty answer as the empty list and names the type of any other answer', () => {
    expect([undefined, null, '', {}, []].map((data) => listOf(data, 'a'))).toEqual(
      Array(5).fill([])
    );
    expect(listOf({ result: [1] }, 'a')).toEqual([1]);
    expect(() => listOf('<html>', 'a')).toThrow(
      'a: PolySwarm answered without the list of results (the answer was a string of 6 characters)'
    );
    expect(() => listOf({ result: null }, 'a')).toThrow('(the answer was an object)');
  });
});

describe('send', () => {
  const sendWith = (error: unknown) =>
    send(
      { client: { request: jest.fn().mockRejectedValue(error) } } as unknown as ActionContext,
      'x',
      {
        method: 'GET',
        url: 'https://api.polyswarm.network/v3/x',
      }
    );
  const failure = (status: number, data: unknown) =>
    Object.assign(new Error(`Request failed with status code ${status}`), {
      response: { status, data },
    });

  it.each([
    [{ errors: 'The id is wrong.\n  Try again' }, 'The id is wrong. Try again'],
    [{ errors: { code: 'X', message: 'Bad rule' }, message: 'ignored' }, 'Bad rule'],
    [{ message: 'Only a message' }, 'Only a message'],
  ])('appends the vendor text of a 400 %#', async (data, text) => {
    const error = failure(400, data);
    await expect(sendWith(error)).rejects.toBe(error);
    expect(error.message).toBe(`Request failed with status code 400: ${text}`);
  });

  it('keeps the status, drops links, cuts the text to 300 characters', async () => {
    const error = failure(422, {
      errors: `see https://s3.example.com/k?X-Amz-Signature=abc now ${'y'.repeat(400)}`,
    });
    await expect(sendWith(error)).rejects.toBe(error);
    expect(error.message).toBe(`Request failed with status code 422: see now ${'y'.repeat(292)}`);
    expect(error.message).not.toMatch(/amazon|Signature|s3\.example/);
    for (const status of [404, 409]) {
      const other = failure(status, { errors: 'gone' });
      await expect(sendWith(other)).rejects.toMatchObject({ response: { status } });
      expect(other.message).toBe(`Request failed with status code ${status}: gone`);
    }
  });

  it('leaves other errors and bodies without text unchanged, and keeps the plan message', async () => {
    for (const [status, data] of [
      [400, { errors: { code: 'AMBIGUOUS_HASH' } }],
      [400, '<html>'],
      [500, { errors: 'boom' }],
      [429, { errors: 'slow down' }],
    ] as const) {
      const error = failure(status, data);
      await expect(sendWith(error)).rejects.toBe(error);
      expect(error.message).toBe(`Request failed with status code ${status}`);
    }
    const refused = await sendWith(failure(403, { errors: 'plan text' })).catch((e: Error) => e);
    expect((refused as Error).message).toMatch(/^x: PolySwarm refused the request \(401\/403\)/);
    expect((refused as Error).message).not.toContain('plan text');
  });

  it.each([
    [{ status: 'error', errors: 'rejected' }, 'x: PolySwarm answered with an error: rejected'],
    [{ status: 'ERROR' }, 'x: PolySwarm answered with an error'],
    [
      { status: 'OK', errors: { message: 'Quota reached' } },
      'x: PolySwarm answered with an error: Quota reached',
    ],
  ])('throws a 200 answer that carries a refusal: %j', async (data, message) => {
    const ctx = {
      client: { request: jest.fn().mockResolvedValue({ data }) },
    } as unknown as ActionContext;
    await expect(
      send(ctx, 'x', { method: 'PUT', url: 'https://api.polyswarm.network/v3/x' })
    ).rejects.toThrow(new RegExp(`^${message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  });

  it.each([
    [{ status: 'OK', errors: [] }],
    [{ status: 'OK', errors: '' }],
    [{ status: 'OK', errors: {} }],
    [{ status: 'OK', errors: null, result: { id: '1' } }],
    [Buffer.from('{"status":"error","errors":"x"}')],
    [new Uint8Array([1, 2, 3])],
    [undefined],
  ])('hands over a 200 answer that is not a refusal: %j', async (data) => {
    const response = { data };
    const ctx = {
      client: { request: jest.fn().mockResolvedValue(response) },
    } as unknown as ActionContext;
    await expect(
      send(ctx, 'x', { method: 'GET', url: 'https://api.polyswarm.network/v3/x' })
    ).resolves.toBe(response);
  });

  it('names the Kibana response limit and the size of an answer that is too large, without a link', async () => {
    const tooLarge = (headers: Record<string, string>) =>
      Object.assign(new Error('maxContentLength size of 1048576 exceeded'), {
        isAxiosError: true,
        code: 'ERR_BAD_RESPONSE',
        config: { url: 'https://s3.example/x?X-Amz-Signature=secret' },
        request: { res: { headers } },
      });
    const errors = [
      await sendWith(tooLarge({ 'content-length': '7340032' })).catch((e: Error) => e),
      await sendWith(tooLarge({})).catch((e: Error) => e),
    ] as Error[];
    expect(errors.map((e) => e.message)).toEqual([
      'x: the answer from PolySwarm (7340032 bytes) is larger than the 1048576-byte limit that Kibana sets for responses (xpack.actions.maxResponseContentLength, 1 MB by default); ask a Kibana administrator to raise it',
      'x: the answer from PolySwarm is larger than the 1048576-byte limit that Kibana sets for responses (xpack.actions.maxResponseContentLength, 1 MB by default); ask a Kibana administrator to raise it',
    ]);
    expect(errors.every((e) => !JSON.stringify(e).includes('Signature') && !e.cause)).toBe(true);
  });
});

describe('hasNoRecords', () => {
  it.each([
    [undefined, true],
    [null, true],
    ['', true],
    [{}, true],
    [[], true],
    [{ status: 'OK' }, true],
    [{ status: 'ok', result: [] }, true],
    [{ result: null }, true],
    [{ message: 'Service unavailable' }, false],
    [{ status: 'OK', result: [{ sha256: 'a' }] }, false],
    [{ status: 'error', errors: 'x' }, false],
    ['text', false],
  ])('hasNoRecords(%j) is %s', (data, expected) => {
    expect(hasNoRecords(data)).toBe(expected);
  });
});

describe('compactSandboxTask', () => {
  interface Summary {
    report: {
      behavior: { processtree: Array<Record<string, unknown>>; summary: Record<string, unknown> };
      network: Record<string, unknown>;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  }
  const entries = (count: number, label: string) =>
    Array.from({ length: count }, (_, i) => `${label}-${i}-${'x'.repeat(120)}`);
  const node = (pid: number, children: unknown[] = []) => ({
    pid,
    parent_id: 1,
    name: `p${pid}.exe`,
    environ: { CommandLine: `cmd ${pid} ${'c'.repeat(400)}`, ComputerName: 'WIN10' },
    threads: entries(26, 't'),
    children,
  });
  // The shape and list lengths of a real finished file detonation (7.5 MB at PolySwarm).
  const finishedFileTask = () => ({
    id: '555',
    status: 'SUCCEEDED',
    sha256: 'a'.repeat(64),
    sandbox: 'cape',
    upload_url: null,
    config: { vm: { slug: 'win-10' } },
    sandbox_artifacts: Array.from({ length: 16 }, (_, i) => ({ id: `${i}`, type: 'dropped_file' })),
    report: {
      malscore: 6.3,
      signatures: Array.from({ length: 16 }, (_, i) => ({
        name: `sig${i}`,
        description: 'd'.repeat(400),
        severity: 1,
        data: Array.from({ length: 12 }, (_d, d) => ({ cid: d, pid: 1, type: 'call' })),
      })),
      dropped: Array.from({ length: 7 }, (_, i) => ({
        name: [`f${i}`],
        sha256: 'b'.repeat(64),
        sha512: 'c'.repeat(128),
        data: 'x'.repeat(2000),
        size: 294,
      })),
      network: { hosts: entries(40, 'h'), tcp: entries(17, 'tcp'), udp: entries(25, 'udp') },
      behavior: {
        processtree: [node(10, [node(11), node(12)]), node(13)],
        processes: Array.from({ length: 18 }, (_, i) => ({
          pid: i,
          calls: Array.from({ length: 2000 }, (_c, c) => ({ api: `Api${c}`, arguments: [c] })),
        })),
        summary: {
          keys: entries(1000, 'key'),
          read_keys: entries(1000, 'rkey'),
          write_keys: entries(709, 'wkey'),
          files: entries(608, 'file'),
          write_files: entries(243, 'wfile'),
          delete_files: entries(225, 'dfile'),
          delete_keys: entries(28, 'dkey'),
          executed_commands: entries(12, 'cmd'),
        },
      },
    },
  });

  it('reduces a finished file detonation to a summary of less than 40 KB', () => {
    const task = finishedFileTask();
    expect(JSON.stringify(task).length).toBeGreaterThan(1_000_000);
    const summary = compactSandboxTask(task) as Summary;
    expect(JSON.stringify(summary).length).toBeLessThan(40_000);
    expect(summary).toMatchObject({ id: '555', status: 'SUCCEEDED', sandbox: 'cape' });
    expect(summary).not.toHaveProperty('upload_url');
    expect(summary).toMatchObject({ config: { vm: { slug: 'win-10' } } });
    expect(summary['sandbox_artifactsTotal']).toBe(16);
    expect(summary.report).toMatchObject({ malscore: 6.3, signaturesTotal: 16, droppedTotal: 7 });
    expect(summary.report.signatures).toHaveLength(16);
    expect(summary.report.signatures).toContainEqual({
      name: 'sig0',
      description: 'd'.repeat(200),
      severity: 1,
    });
    expect((summary.report.dropped as unknown[])[0]).toEqual({
      name: ['f0'],
      sha256: 'b'.repeat(64),
      size: 294,
    });
    expect(task.report.behavior.processes).toHaveLength(18);
  });

  it('flattens the process tree, counts the behavior summary and the network lists', () => {
    const { report } = compactSandboxTask(finishedFileTask()) as Summary;
    const { behavior, network } = report;
    expect(behavior).toMatchObject({
      processCount: 18,
      processesOmitted: true,
      processtreeTotal: 4,
    });
    expect(behavior).not.toHaveProperty('processes');
    expect(behavior.processtree).toEqual([
      { pid: 10, parent_id: 1, name: 'p10.exe', commandLine: `cmd 10 ${'c'.repeat(193)}` },
      { pid: 11, parent_id: 1, name: 'p11.exe', commandLine: `cmd 11 ${'c'.repeat(193)}` },
      { pid: 12, parent_id: 1, name: 'p12.exe', commandLine: `cmd 12 ${'c'.repeat(193)}` },
      { pid: 13, parent_id: 1, name: 'p13.exe', commandLine: `cmd 13 ${'c'.repeat(193)}` },
    ]);
    const totals = {
      keys: 1000,
      read_keys: 1000,
      write_keys: 709,
      files: 608,
      write_files: 243,
      delete_files: 225,
      delete_keys: 28,
      executed_commands: 12,
    };
    expect(behavior.summary).toEqual(
      Object.fromEntries(Object.entries(totals).map(([name, total]) => [`${name}Total`, total]))
    );
    expect(network).toMatchObject({ hostsTotal: 40, tcpTotal: 17, udpTotal: 25 });
    expect(network.hosts).toHaveLength(25);
    expect(network).not.toHaveProperty('tcp');
    expect(network).not.toHaveProperty('udp');
  });

  it('cuts a process list at 50 and any other list at 25 entries, each with its real total', () => {
    const many = Array.from({ length: 60 }, (_, i) => node(i));
    const summary = compactSandboxTask({
      report: {
        behavior: { processtree: many },
        signatures: entries(40, 's').map((name) => ({ name })),
        ttp: entries(30, 't'),
        note: 'n'.repeat(500),
      },
    }) as Summary;
    expect(summary.report.behavior.processtree).toHaveLength(50);
    expect(summary.report.behavior).toMatchObject({ processtreeTotal: 60 });
    expect(summary.report).toMatchObject({ signaturesTotal: 40, ttpTotal: 30 });
    expect(summary.report.signatures).toHaveLength(25);
    expect(summary.report.ttp).toHaveLength(25);
    expect(summary.report.note).toBe('n'.repeat(300));
  });

  it('returns a task without a report, and anything that is not an object, unchanged but for the upload link', () => {
    const urlTask = { id: '9', status: 'SUCCEEDED', upload_url: null, sandbox: 'cape' };
    expect(compactSandboxTask(urlTask)).toEqual({ id: '9', status: 'SUCCEEDED', sandbox: 'cape' });
    expect(compactSandboxTask({ id: '9', report: { malscore: 4 } })).toEqual({
      id: '9',
      report: { malscore: 4 },
    });
    expect(compactSandboxTask(null)).toBeNull();
    expect(compactSandboxTask('x')).toBe('x');
  });
});

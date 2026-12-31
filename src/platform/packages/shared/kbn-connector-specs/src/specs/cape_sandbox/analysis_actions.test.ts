/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { AxiosError } from 'axios';
import { API, file, htmlPage, httpError, json, mockClient, parse, run } from './test_helpers';

const MB = 1_048_576;
const MAX_REPORT = 204_800;
const BINARY = { responseType: 'arraybuffer' };
const JSON_TYPE = { 'content-type': 'application/json' };
// The error Axios raises when an answer passes Kibana's response limit: no response object.
const overLimit = () =>
  new AxiosError('maxContentLength size of 1048576 exceeded', AxiosError.ERR_BAD_RESPONSE, {
    maxContentLength: 1_048_576,
  } as InternalAxiosRequestConfig);
const envelope = (text: string) =>
  file(JSON.stringify({ error: true, error_value: text }), JSON_TYPE);

describe('getReport', () => {
  it('downloads the lite report of a task by default and returns it parsed', async () => {
    const report = { info: { id: 42 }, malscore: 7.5, signatures: [{ name: 'injection' }] };
    mockClient.get.mockResolvedValueOnce(file(JSON.stringify(report), JSON_TYPE));
    await expect(run('getReport', { taskId: 42 })).resolves.toEqual(report);
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/tasks/get/report/42/litereport/`, BINARY);
  });

  it('asks for the full report when reportFormat is json', async () => {
    mockClient.get.mockResolvedValueOnce(file(JSON.stringify({ info: { id: 1 } }), JSON_TYPE));
    await run('getReport', { taskId: 1, reportFormat: 'json' });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/tasks/get/report/1/json/`, BINARY);
    expect(parse('getReport', { taskId: 1, reportFormat: 'html' }).success).toBe(false);
  });

  it('throws the CAPE text while the task is still being analyzed', async () => {
    mockClient.get.mockResolvedValueOnce(envelope('Task is still being analyzed'));
    await expect(run('getReport', { taskId: 42 })).rejects.toThrow(
      'getReport: Task is still being analyzed'
    );
  });

  it('throws the CAPE text for a task with a TLP of RED', async () => {
    mockClient.get.mockResolvedValueOnce(envelope('Task has a TLP of RED'));
    await expect(run('getReport', { taskId: 42 })).rejects.toThrow(
      'getReport: Task has a TLP of RED'
    );
  });

  it('throws on the HTML page CAPE shows a user without the download permission', async () => {
    mockClient.get.mockResolvedValueOnce(htmlPage());
    await expect(run('getReport', { taskId: 42 })).rejects.toThrow(
      'getReport: CAPE answered an HTML page instead of the API answer (HTTP 200)'
    );
  });

  it('refuses a report over 200 KB from its Content-Length and points to litereport', async () => {
    mockClient.get.mockResolvedValueOnce({
      status: 200,
      data: Buffer.from('{}'),
      headers: { ...JSON_TYPE, 'content-length': String(MAX_REPORT + 1) },
    });
    await expect(
      run('getReport', { taskId: 42, reportFormat: 'json', maxBytes: MAX_REPORT })
    ).rejects.toThrow(
      'getReport: the file is larger than the limit of 204800 bytes. Use reportFormat litereport for a smaller report.'
    );
  });

  it('does not suggest litereport when the lite report is already too large', async () => {
    mockClient.get.mockResolvedValueOnce({
      status: 200,
      data: Buffer.from('{}'),
      headers: { ...JSON_TYPE, 'content-length': String(MAX_REPORT + 1) },
    });
    await expect(run('getReport', { taskId: 42, maxBytes: MAX_REPORT })).rejects.toThrow(
      /^getReport: the file is larger than the limit of 204800 bytes$/
    );
  });

  it('refuses a report over 50 KB by default and accepts exactly 50 KB', async () => {
    const report = (size: number) => {
      const head = JSON.stringify({ info: { id: 42 }, pad: '' });
      return JSON.stringify({ info: { id: 42 }, pad: 'x'.repeat(size - head.length) });
    };
    mockClient.get.mockResolvedValueOnce(file(report(51_201), JSON_TYPE));
    await expect(run('getReport', { taskId: 42 })).rejects.toThrow(
      'getReport: the file is larger than the limit of 51200 bytes'
    );
    mockClient.get.mockResolvedValueOnce(file(report(51_200), JSON_TYPE));
    await expect(run('getReport', { taskId: 42 })).resolves.toMatchObject({ info: { id: 42 } });
  });

  it('lets the Axios error of an answer over the Kibana response limit through unchanged', async () => {
    const limitError = overLimit();
    mockClient.get.mockRejectedValueOnce(limitError);
    await expect(run('getReport', { taskId: 42, maxBytes: MAX_REPORT })).rejects.toBe(limitError);
  });

  it('throws an HTTP 500 of CAPE unchanged', async () => {
    const serverError = new AxiosError(
      'Request failed with status code 500',
      AxiosError.ERR_BAD_RESPONSE,
      undefined,
      undefined,
      { status: 500, data: {}, headers: {} } as AxiosResponse
    );
    mockClient.get.mockRejectedValueOnce(serverError);
    await expect(run('getReport', { taskId: 42 })).rejects.toBe(serverError);
  });

  it('refuses an input key the action does not know', () => {
    expect(parse('getReport', { taskId: 1, unknown: true }).success).toBe(false);
    expect(parse('getTaskStatus', { taskId: 1, unknown: true }).success).toBe(false);
    expect(parse('getDroppedFiles', { taskId: 1, unknown: true }).success).toBe(false);
    expect(parse('listMachines', { unknown: true }).success).toBe(false);
  });

  it('takes maxBytes from 1 to 204800 and does not send it to CAPE', async () => {
    expect(parse('getReport', { taskId: 1, maxBytes: MAX_REPORT }).success).toBe(true);
    expect(parse('getReport', { taskId: 1, maxBytes: MAX_REPORT + 1 }).success).toBe(false);
    expect(parse('getReport', { taskId: 1, maxBytes: 0 }).success).toBe(false);
    mockClient.get.mockResolvedValueOnce(file(JSON.stringify({ info: { id: 1 } }), JSON_TYPE));
    await run('getReport', { taskId: 1, maxBytes: 100_000 });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/tasks/get/report/1/litereport/`, BINARY);
  });
});

describe('getPcap', () => {
  it('returns the capture as base64 with its file name, type and size', async () => {
    const pcap = Buffer.from([0xd4, 0xc3, 0xb2, 0xa1, 0x02]);
    mockClient.get.mockResolvedValueOnce(
      file(pcap, {
        'content-type': 'application/vnd.tcpdump.pcap',
        'content-disposition': 'attachment; filename=42_dump.pcap',
      })
    );
    await expect(run('getPcap', { taskId: 42 })).resolves.toEqual({
      taskId: 42,
      fileName: '42_dump.pcap',
      contentType: 'application/vnd.tcpdump.pcap',
      sizeBytes: 5,
      contentBase64: pcap.toString('base64'),
    });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/tasks/get/pcap/42/`, BINARY);
  });

  it('throws the CAPE text when the task has no capture', async () => {
    mockClient.get.mockResolvedValueOnce(envelope('PCAP does not exist'));
    await expect(run('getPcap', { taskId: 42 })).rejects.toThrow('getPcap: PCAP does not exist');
  });

  it('throws when CAPE answers JSON that is not an error instead of the file', async () => {
    mockClient.get.mockResolvedValueOnce(
      file(JSON.stringify({ error: false, data: [] }), JSON_TYPE)
    );
    await expect(run('getPcap', { taskId: 42 })).rejects.toThrow(
      'getPcap: CAPE answered JSON instead of the file'
    );
  });

  it('returns padded standard base64 that decodes to the exact bytes of both downloads', async () => {
    const bytes = Buffer.from([0xfb, 0xff, 0xbf, 0x00, 0x3e]);
    mockClient.get
      .mockResolvedValueOnce(file(bytes, { 'content-type': 'application/vnd.tcpdump.pcap' }))
      .mockResolvedValueOnce(file(bytes, { 'content-type': 'application/zip' }));
    for (const action of ['getPcap', 'getDroppedFiles']) {
      const { contentBase64 } = (await run(action, { taskId: 42 })) as { contentBase64: string };
      expect(contentBase64).toBe('+/+/AD4=');
      expect(Buffer.from(contentBase64, 'base64').equals(bytes)).toBe(true);
      expect(Buffer.from(contentBase64, 'base64').toString('base64')).toBe(contentBase64);
    }
  });

  it('refuses a capture whose received bytes pass 10 MB', async () => {
    mockClient.get.mockResolvedValueOnce({
      status: 200,
      data: Buffer.alloc(10 * MB + 1),
      headers: { 'content-type': 'application/vnd.tcpdump.pcap' },
    });
    await expect(run('getPcap', { taskId: 42 })).rejects.toThrow(
      'getPcap: the file is larger than the limit of 10485760 bytes'
    );
  });

  it('lets the Axios error of a capture over the Kibana response limit through unchanged', async () => {
    const limitError = overLimit();
    mockClient.get.mockRejectedValueOnce(limitError);
    await expect(run('getPcap', { taskId: 42 })).rejects.toBe(limitError);
  });

  it('accepts a capture of exactly 10 MB', async () => {
    mockClient.get.mockResolvedValueOnce(
      file(Buffer.alloc(10 * MB), { 'content-type': 'application/vnd.tcpdump.pcap' })
    );
    await expect(run('getPcap', { taskId: 42 })).resolves.toMatchObject({
      sizeBytes: 10 * MB,
      fileName: '42_dump.pcap',
    });
  });
});

describe('getDroppedFiles', () => {
  it('sends max_size 10 by default and returns the zip as base64', async () => {
    const zip = Buffer.from('PK\u0003\u0004');
    mockClient.get.mockResolvedValueOnce(
      file(zip, {
        'content-type': 'application/zip',
        'content-disposition': 'attachment; filename=42_dropped.zip',
      })
    );
    await expect(run('getDroppedFiles', { taskId: 42 })).resolves.toEqual({
      taskId: 42,
      fileName: '42_dropped.zip',
      contentType: 'application/zip',
      sizeBytes: 4,
      contentBase64: zip.toString('base64'),
    });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/tasks/get/dropped/42/`, {
      ...BINARY,
      params: { max_size: 10 },
    });
  });

  it('checks the archive against maxSizeMb in bytes, not whole MB', async () => {
    mockClient.get.mockResolvedValueOnce(
      file(Buffer.alloc(2 * MB + 1), { 'content-type': 'application/zip' })
    );
    await expect(run('getDroppedFiles', { taskId: 42, maxSizeMb: 2 })).rejects.toThrow(
      'getDroppedFiles: the file is larger than the limit of 2097152 bytes'
    );
    expect(mockClient.get.mock.calls[0][1]).toEqual({ ...BINARY, params: { max_size: 2 } });
  });

  it('throws the CAPE text when the sample dropped no files', async () => {
    mockClient.get.mockResolvedValueOnce(envelope('No files dropped for task 42'));
    await expect(run('getDroppedFiles', { taskId: 42 })).rejects.toThrow(
      'getDroppedFiles: No files dropped for task 42'
    );
  });

  it('takes maxSizeMb from 1 to 10', () => {
    expect(parse('getDroppedFiles', { taskId: 1, maxSizeMb: 10 }).success).toBe(true);
    expect(parse('getDroppedFiles', { taskId: 1, maxSizeMb: 11 }).success).toBe(false);
    expect(parse('getDroppedFiles', { taskId: 1, maxSizeMb: 0 }).success).toBe(false);
  });
});

describe('listMachines and getStatus', () => {
  it('listMachines returns the machines CAPE lists', async () => {
    const answer = { error: [], data: [{ label: 'win10', platform: 'windows', locked: false }] };
    mockClient.get.mockResolvedValueOnce(json(answer));
    await expect(run('listMachines', {})).resolves.toEqual(answer);
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/machines/list/`, {});
  });

  it('listMachines throws the CAPE text when the API is disabled', async () => {
    mockClient.get.mockResolvedValueOnce(
      json({ error: true, error_value: 'Machine list API is disabled' })
    );
    await expect(run('listMachines', {})).rejects.toThrow(
      'listMachines: Machine list API is disabled'
    );
  });

  it('getStatus returns the instance counters', async () => {
    const answer = {
      error: false,
      data: { version: '2.4', machines: { total: 1, available: 1 }, tasks: { pending: 3 } },
    };
    mockClient.get.mockResolvedValueOnce(json(answer));
    await expect(run('getStatus', {})).resolves.toEqual(answer);
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/cuckoo/status/`, {});
  });

  it('getStatus throws a 403 with its status, once', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(403, { detail: 'Forbidden' }));
    await expect(run('getStatus', {})).rejects.toMatchObject({ response: { status: 403 } });
    expect(mockClient.get).toHaveBeenCalledTimes(1);
  });
});

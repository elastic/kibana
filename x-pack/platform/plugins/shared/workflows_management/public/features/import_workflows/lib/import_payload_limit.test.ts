/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getImportPayloadTooLargeMessage,
  getPayloadTooLarge,
  IMPORT_MAX_PAYLOAD_SETTING,
  ImportPayloadTooLargeError,
} from './import_payload_limit';

const ONE_MB = 1024 * 1024;

const createHttpError = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), {
    response: { status },
    body: { statusCode: status },
  });

const smallWorkflows = [{ id: 'small', yaml: 'name: small' }];
const largeWorkflows = [{ id: 'large', yaml: 'x'.repeat(ONE_MB) }];

describe('getPayloadTooLarge', () => {
  it.each([413, 502])('reports the limit for a %s over the configured limit', (status) => {
    const result = getPayloadTooLarge(createHttpError(status), largeWorkflows, ONE_MB);

    expect(result?.limitBytes).toBe(ONE_MB);
    expect(result?.requestBytes).toBeGreaterThan(ONE_MB);
  });

  it('treats a 413 as a size error without a limit when none is configured', () => {
    const result = getPayloadTooLarge(createHttpError(413), largeWorkflows, undefined);

    expect(result?.requestBytes).toBeGreaterThan(ONE_MB);
    expect(result?.limitBytes).toBeUndefined();
  });

  it('does not claim the configured limit for a 413 on a body under it', () => {
    const result = getPayloadTooLarge(createHttpError(413), smallWorkflows, ONE_MB);

    expect(result).toBeDefined();
    expect(result?.limitBytes).toBeUndefined();
  });

  it('ignores a 502 for a body within the configured limit', () => {
    expect(getPayloadTooLarge(createHttpError(502), smallWorkflows, ONE_MB)).toBeUndefined();
  });

  it('ignores a 502 when no limit is configured', () => {
    expect(getPayloadTooLarge(createHttpError(502), largeWorkflows, undefined)).toBeUndefined();
  });

  it.each([400, 403, 500])('ignores a %s response', (status) => {
    expect(getPayloadTooLarge(createHttpError(status), largeWorkflows, ONE_MB)).toBeUndefined();
  });

  it('ignores errors that are not HTTP errors', () => {
    expect(getPayloadTooLarge(new Error('boom'), largeWorkflows, ONE_MB)).toBeUndefined();
    expect(getPayloadTooLarge('boom', largeWorkflows, ONE_MB)).toBeUndefined();
  });
});

describe('getImportPayloadTooLargeMessage', () => {
  it('names both sizes, says the size is uncompressed, and names the setting', () => {
    const message = getImportPayloadTooLargeMessage({
      requestBytes: 3.2 * ONE_MB,
      limitBytes: ONE_MB,
    });

    expect(message).toContain('3.2 MB uncompressed');
    expect(message).toContain('over the 1.0 MB limit');
    expect(message).toContain(IMPORT_MAX_PAYLOAD_SETTING);
  });

  it('does not name a limit when it is unknown', () => {
    const message = getImportPayloadTooLargeMessage({ requestBytes: 3.2 * ONE_MB });

    expect(message).toContain('3.2 MB uncompressed');
    expect(message).toContain('over the size limit');
    expect(message).toContain(IMPORT_MAX_PAYLOAD_SETTING);
  });

  it('does not suggest the setting on serverless', () => {
    const message = getImportPayloadTooLargeMessage(
      { requestBytes: 3.2 * ONE_MB, limitBytes: ONE_MB },
      { isServerless: true }
    );

    expect(message).toContain('over the 1.0 MB limit');
    expect(message).toContain('Import fewer workflows at a time.');
    expect(message).not.toContain(IMPORT_MAX_PAYLOAD_SETTING);
    expect(message).not.toContain('kibana.yml');
  });

  it('keeps small limits distinguishable', () => {
    const message = getImportPayloadTooLargeMessage({ requestBytes: 2048, limitBytes: 1024 });

    expect(message).toContain('2.0 KB uncompressed');
    expect(message).toContain('over the 1.0 KB limit');
  });

  it('is the message of ImportPayloadTooLargeError', () => {
    const details = { requestBytes: 2 * ONE_MB, limitBytes: ONE_MB };

    expect(new ImportPayloadTooLargeError(details).message).toBe(
      getImportPayloadTooLargeMessage(details)
    );
  });
});

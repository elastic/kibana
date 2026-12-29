/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttachmentResolveContext } from '@kbn/agent-builder-server/attachments';
import { createResolveContextMock } from '../../test_utils';
import {
  ATTACHMENT_RESOLVE_CONCURRENCY,
  validateAttachmentInputs,
} from './validate_attachment_inputs';
import type { AttachmentTypeRegistry } from './attachment_type_registry';

const createRegistry = (definition?: {
  validate: (
    input: unknown
  ) => Promise<{ valid: true; data: unknown } | { valid: false; error: string }>;
  resolve?: (origin: string, context: AttachmentResolveContext) => Promise<unknown>;
}): AttachmentTypeRegistry =>
  ({
    has: () => definition !== undefined,
    get: () => definition,
  }) as unknown as AttachmentTypeRegistry;

describe('validateAttachmentInputs', () => {
  const resolveContext = createResolveContextMock();
  const validateContext = { request: resolveContext.request };

  describe('Converse attachment input scenarios (structural + resolution)', () => {
    it('only data: validates using inline data', async () => {
      const registry = createRegistry({
        validate: async (input) => ({ valid: true, data: input }),
      });

      await expect(
        validateAttachmentInputs({
          attachments: [{ type: 'text', data: { body: 'only-data' } }],
          registry,
          resolveContext,
          validateContext,
        })
      ).resolves.toEqual([expect.objectContaining({ type: 'text', data: { body: 'only-data' } })]);
    });

    it('only origin: resolves when resolve() and context are available', async () => {
      const resolved = { body: 'from-origin' };
      const registry = createRegistry({
        validate: async (input) => ({ valid: true, data: input }),
        resolve: async () => resolved,
      });

      await expect(
        validateAttachmentInputs({
          attachments: [{ type: 'text', origin: 'dashboard-id' }],
          registry,
          resolveContext,
          validateContext,
        })
      ).resolves.toEqual([
        expect.objectContaining({ type: 'text', data: resolved, origin: 'dashboard-id' }),
      ]);
    });

    it('data and origin: uses inline data and does not call resolve', async () => {
      const resolve = jest.fn().mockRejectedValue(new Error('resolve should not run'));
      const registry = createRegistry({
        validate: async (input) => ({ valid: true, data: input }),
        resolve,
      });

      await expect(
        validateAttachmentInputs({
          attachments: [{ type: 'text', data: { body: 'inline' }, origin: 'so-1' }],
          registry,
          resolveContext,
          validateContext,
        })
      ).resolves.toEqual([
        expect.objectContaining({ type: 'text', data: { body: 'inline' }, origin: 'so-1' }),
      ]);

      expect(resolve).not.toHaveBeenCalled();
    });

    it('neither data nor origin: fails before type validation', async () => {
      const registry = createRegistry({
        validate: async (input) => ({ valid: true, data: input }),
      });

      await expect(
        validateAttachmentInputs({
          attachments: [{ type: 'text' }],
          registry,
          resolveContext,
          validateContext,
        })
      ).rejects.toThrow(
        'Attachment validation failed: Either data or origin must be provided for an attachment'
      );
    });
  });

  it('validates and normalizes every input', async () => {
    const registry = createRegistry({
      validate: async () => ({ valid: true, data: { text: 'validated' } }),
    });

    await expect(
      validateAttachmentInputs({
        attachments: [
          {
            type: 'test-attachment',
            data: { text: 'user message' },
            description: 'User message attachment',
            hidden: true,
            origin: 'saved-object:1',
            group_id: 'group-1',
          },
        ],
        registry,
        resolveContext,
        validateContext,
      })
    ).resolves.toEqual([
      {
        id: expect.any(String),
        type: 'test-attachment',
        data: { text: 'validated' },
        description: 'User message attachment',
        hidden: true,
        origin: 'saved-object:1',
        group_id: 'group-1',
      },
    ]);
  });

  it('returns undefined when there are no inputs', async () => {
    await expect(
      validateAttachmentInputs({
        attachments: undefined,
        registry: createRegistry(),
        resolveContext,
        validateContext,
      })
    ).resolves.toBeUndefined();
  });

  it('rejects unknown attachment types', async () => {
    await expect(
      validateAttachmentInputs({
        attachments: [{ type: 'bad', data: {} }],
        registry: createRegistry(),
        resolveContext,
        validateContext,
      })
    ).rejects.toThrow('Attachment validation failed: Unknown attachment type: bad');
  });

  it('rejects the request on the first invalid input', async () => {
    const registry = createRegistry({
      validate: async () => ({ valid: false, error: 'not valid' }),
    });

    await expect(
      validateAttachmentInputs({
        attachments: [{ type: 'test-attachment', data: {} }],
        registry,
        resolveContext,
        validateContext,
      })
    ).rejects.toThrow('Attachment validation failed: not valid');
  });
  describe('several inputs', () => {
    const createDeferred = () => {
      let resolve: (value: unknown) => void = () => {};
      const promise = new Promise<unknown>((res) => {
        resolve = res;
      });
      return { promise, resolve };
    };

    const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

    it('resolves all inputs at the same time and keeps their order', async () => {
      const deferreds = { a: createDeferred(), b: createDeferred(), c: createDeferred() };
      const resolve = jest.fn(
        (origin: string) => deferreds[origin as keyof typeof deferreds].promise
      );
      const registry = createRegistry({
        validate: async (input) => ({ valid: true, data: input }),
        resolve,
      });

      const result = validateAttachmentInputs({
        attachments: ['a', 'b', 'c'].map((origin) => ({ type: 'binary', origin })),
        registry,
        resolveContext,
        validateContext,
      });
      await flushPromises();

      expect(resolve).toHaveBeenCalledTimes(3);

      deferreds.c.resolve({ text: 'c' });
      deferreds.a.resolve({ text: 'a' });
      deferreds.b.resolve({ text: 'b' });

      await expect(result).resolves.toEqual([
        expect.objectContaining({ origin: 'a', data: { text: 'a' } }),
        expect.objectContaining({ origin: 'b', data: { text: 'b' } }),
        expect.objectContaining({ origin: 'c', data: { text: 'c' } }),
      ]);
    });

    it(`resolves at most ${ATTACHMENT_RESOLVE_CONCURRENCY} inputs at the same time`, async () => {
      let running = 0;
      let mostRunning = 0;
      const resolve = jest.fn(async () => {
        running += 1;
        mostRunning = Math.max(mostRunning, running);
        await flushPromises();
        running -= 1;
        return { text: 'read' };
      });
      const registry = createRegistry({
        validate: async (input) => ({ valid: true, data: input }),
        resolve,
      });
      const count = ATTACHMENT_RESOLVE_CONCURRENCY + 5;

      await expect(
        validateAttachmentInputs({
          attachments: Array.from({ length: count }, (_, index) => ({
            type: 'binary',
            origin: `file-${index}`,
          })),
          registry,
          resolveContext,
          validateContext,
        })
      ).resolves.toHaveLength(count);

      expect(resolve).toHaveBeenCalledTimes(count);
      expect(mostRunning).toBe(ATTACHMENT_RESOLVE_CONCURRENCY);
    });

    it('rejects with the error of the input that fails', async () => {
      const registry = createRegistry({
        validate: async (input) => ({ valid: true, data: input }),
        resolve: async (origin) => {
          if (origin === 'broken') {
            throw new Error('Could not read the file');
          }
          return { text: origin };
        },
      });

      await expect(
        validateAttachmentInputs({
          attachments: [
            { type: 'binary', origin: 'ok-1' },
            { type: 'binary', origin: 'broken' },
            { type: 'binary', origin: 'ok-2' },
          ],
          registry,
          resolveContext,
          validateContext,
        })
      ).rejects.toThrow('Attachment validation failed: Could not read the file');
    });

    it('rejects an unknown type before resolving any input', async () => {
      const resolve = jest.fn(async () => ({ text: 'read' }));
      const definition = {
        validate: async (input: unknown) => ({ valid: true, data: input }),
        resolve,
      };
      const registry = {
        get: (type: string) => (type === 'binary' ? definition : undefined),
      } as unknown as AttachmentTypeRegistry;

      await expect(
        validateAttachmentInputs({
          attachments: [
            { type: 'binary', origin: 'file-1' },
            { type: 'bad', data: {} },
          ],
          registry,
          resolveContext,
          validateContext,
        })
      ).rejects.toThrow('Attachment validation failed: Unknown attachment type: bad');

      expect(resolve).not.toHaveBeenCalled();
    });
  });
});

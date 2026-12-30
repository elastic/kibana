/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AttachmentVersionRef,
  VersionedAttachment,
} from '@kbn/agent-builder-common/attachments';
import { hashContent, getLatestVersion, getVersion } from '@kbn/agent-builder-common/attachments';
import {
  createAttachmentStateManager,
  type AttachmentStateManager,
} from './attachment_state_manager';
import type { AttachmentTypeDefinition } from './type_definition';

describe('AttachmentStateManager', () => {
  let manager: AttachmentStateManager;
  const mockContext = { request: {} as any, spaceId: 'default', savedObjectsClient: {} as any };

  let resolvedByRefPayload: Record<string, unknown> = { value: 'resolved-1' };
  let isStaleResult: boolean = false;
  let resolvedStalePayload: Record<string, unknown> | undefined = { fresh: true };

  const getTypeDefinition = (type: string): AttachmentTypeDefinition | undefined => {
    switch (type) {
      case 'staleable':
        return {
          id: 'staleable',
          validate: (input: unknown) => ({ valid: true, data: input as any }),
          format: () => ({ getRepresentation: () => ({ type: 'text', value: '' }) }),
          resolve: async (_origin: string) => resolvedStalePayload,
          isStale: async () => isStaleResult,
        } as any;
      case 'staleable_no_resolve':
        return {
          id: 'staleable_no_resolve',
          validate: (input: unknown) => ({ valid: true, data: input as any }),
          format: () => ({ getRepresentation: () => ({ type: 'text', value: '' }) }),
          isStale: async () => true,
          // no resolve
        } as any;
      case 'text':
        return {
          id: 'text',
          validate: (input: unknown) => {
            if (
              typeof input === 'object' &&
              input !== null &&
              typeof (input as any).content === 'string'
            ) {
              return { valid: true, data: input as any };
            }
            return { valid: false, error: 'Expected { content: string }' };
          },
          format: () => ({ getRepresentation: () => ({ type: 'text', value: '' }) }),
        } as any;
      case 'screen_context':
        return {
          id: 'screen_context',
          validate: (input: unknown) => {
            if (typeof input !== 'object' || input === null) {
              return { valid: false, error: 'Expected object' };
            }
            const data = input as Record<string, unknown>;
            if (
              data.url === undefined &&
              data.app === undefined &&
              data.description === undefined &&
              data.additional_data === undefined
            ) {
              return { valid: false, error: 'Expected at least one field to be present' };
            }
            return { valid: true, data: input as any };
          },
          format: () => ({ getRepresentation: () => ({ type: 'text', value: '' }) }),
        } as any;
      case 'esql':
        return {
          id: 'esql',
          validate: (input: unknown) => {
            if (
              typeof input === 'object' &&
              input !== null &&
              typeof (input as any).query === 'string'
            ) {
              return { valid: true, data: input as any };
            }
            return { valid: false, error: 'Expected { query: string }' };
          },
          format: () => ({ getRepresentation: () => ({ type: 'text', value: '' }) }),
        } as any;
      case 'by_ref':
        return {
          id: 'by_ref',
          validate: (input: unknown) => {
            if (
              typeof input === 'object' &&
              input !== null &&
              typeof (input as any).ref === 'string'
            ) {
              return { valid: true, data: input as any };
            }
            return { valid: false, error: 'Expected { ref: string }' };
          },
          format: () => ({ getRepresentation: () => ({ type: 'text', value: '' }) }),
          resolve: async () => resolvedByRefPayload,
        } as any;
      default:
        return undefined;
    }
  };

  beforeEach(() => {
    manager = createAttachmentStateManager([], { getTypeDefinition });
    resolvedByRefPayload = { value: 'resolved-1' };
  });

  // Helper to create a test attachment
  const createTestAttachment = (
    overrides: Partial<VersionedAttachment> = {}
  ): VersionedAttachment => ({
    id: 'test-att-1',
    type: 'text',
    versions: [
      {
        version: 1,
        data: { content: 'Hello' },
        created_at: '2025-01-01T00:00:00Z',
        content_hash: hashContent({ content: 'Hello' }),
        estimated_tokens: 5,
      },
    ],
    current_version: 1,
    active: true,
    ...overrides,
  });

  describe('add()', () => {
    it('creates a new attachment with version 1', async () => {
      const attachment = await manager.add({
        type: 'text',
        data: { content: 'Hello World' },
        description: 'My attachment',
      });

      expect(attachment.id).toBeDefined();
      expect(attachment.type).toBe('text');
      expect(attachment.current_version).toBe(1);
      expect(attachment.versions).toHaveLength(1);
      expect(attachment.versions[0].version).toBe(1);
      expect(attachment.versions[0].data).toEqual({ content: 'Hello World' });
      expect(attachment.description).toBe('My attachment');
      expect(attachment.active).toBe(true);
    });

    it('uses explicit ID when provided', async () => {
      const attachment = await manager.add({
        id: 'custom-id-123',
        type: 'text',
        data: { content: 'Test' },
      });

      expect(attachment.id).toBe('custom-id-123');
    });

    it('generates UUID when ID not provided', async () => {
      const attachment = await manager.add({
        type: 'text',
        data: { content: 'Test' },
      });

      // UUID format check
      expect(attachment.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      );
    });

    it('computes content hash', async () => {
      const data = { content: 'Test content' };
      const attachment = await manager.add({
        type: 'text',
        data,
      });

      expect(attachment.versions[0].content_hash).toBe(hashContent(data));
    });

    it('estimates tokens', async () => {
      const attachment = await manager.add({
        type: 'text',
        data: { content: 'a'.repeat(100) }, // ~100 chars
      });

      expect(attachment.versions[0].estimated_tokens).toBeGreaterThan(0);
    });

    it('sets hidden flag when provided', async () => {
      const attachment = await manager.add({
        type: 'screen_context',
        data: { url: 'http://example.com' },
        hidden: true,
      });

      expect(attachment.hidden).toBe(true);
    });

    it('marks state as dirty', async () => {
      expect(manager.hasChanges()).toBe(false);

      await manager.add({ type: 'text', data: { content: 'Test' } });

      expect(manager.hasChanges()).toBe(true);
    });

    it('throws when adding invalid data for a built-in type', async () => {
      await expect(manager.add({ type: 'text', data: {} as any })).rejects.toThrow(
        'Invalid attachment data for type "text"'
      );
    });

    it('persists group_id on the VersionedAttachment when provided', async () => {
      const attachment = await manager.add({
        type: 'text',
        data: { content: 'grouped' },
        group_id: 'alert-batch-1',
      });

      expect(attachment.group_id).toBe('alert-batch-1');
    });

    it('omits group_id from the VersionedAttachment when not provided', async () => {
      const attachment = await manager.add({
        type: 'text',
        data: { content: 'standalone' },
      });

      expect(attachment.group_id).toBeUndefined();
    });
  });

  describe('get()', () => {
    it('returns the attachment by ID', async () => {
      const added = await manager.add({ id: 'test-1', type: 'text', data: { content: 'Test' } });

      const retrieved = manager.get('test-1');

      expect(retrieved?.id).toEqual('test-1');
      expect(retrieved?.data.data).toEqual(added.versions[0].data);
    });

    it('returns undefined for non-existent ID', () => {
      const result = manager.get('non-existent');

      expect(result).toBeUndefined();
    });
  });

  describe('getLatest()', () => {
    it('returns the current version', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'v1' } });
      await manager.update('test-1', { data: { content: 'v2' } });

      const record = manager.getAttachmentRecord('test-1')!;
      const latest = getLatestVersion(record);

      expect(latest?.version).toBe(2);
      expect(latest?.data).toEqual({ content: 'v2' });
    });

    it('returns undefined for non-existent attachment', () => {
      const record = manager.getAttachmentRecord('non-existent');
      expect(record).toBeUndefined();
    });
  });

  describe('getVersion()', () => {
    it('retrieves specific version by number', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'v1' } });
      await manager.update('test-1', { data: { content: 'v2' } });
      await manager.update('test-1', { data: { content: 'v3' } });

      const record = manager.getAttachmentRecord('test-1')!;
      const v2 = getVersion(record, 2);

      expect(v2?.version).toBe(2);
      expect(v2?.data).toEqual({ content: 'v2' });
    });

    it('returns undefined for non-existent version', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'v1' } });

      const record = manager.getAttachmentRecord('test-1')!;
      expect(getVersion(record, 99)).toBeUndefined();
    });
  });

  describe('getActive()', () => {
    it('filters out deleted attachments', async () => {
      await manager.add({ id: 'active-1', type: 'text', data: { content: 'Active 1' } });
      await manager.add({ id: 'active-2', type: 'text', data: { content: 'Active 2' } });
      await manager.add({ id: 'deleted-1', type: 'text', data: { content: 'Deleted' } });

      manager.delete('deleted-1');

      const active = manager.getActive();

      expect(active).toHaveLength(2);
      expect(active.map((a) => a.id)).toEqual(['active-1', 'active-2']);
    });

    it('returns empty array when all deleted', async () => {
      await manager.add({ id: 'att-1', type: 'text', data: { content: 'Test' } });
      manager.delete('att-1');

      expect(manager.getActive()).toHaveLength(0);
    });
  });

  describe('getAll()', () => {
    it('returns all attachments including deleted', async () => {
      await manager.add({ id: 'active-1', type: 'text', data: { content: 'Active' } });
      await manager.add({ id: 'deleted-1', type: 'text', data: { content: 'Deleted' } });
      manager.delete('deleted-1');

      const all = manager.getAll();

      expect(all).toHaveLength(2);
      expect(all.map((a) => a.id).sort()).toEqual(['active-1', 'deleted-1']);
    });
  });

  describe('update()', () => {
    it('creates new version when content changes', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'v1' } });

      const updated = await manager.update('test-1', { data: { content: 'v2' } });

      expect(updated?.current_version).toBe(2);
      expect(updated?.versions).toHaveLength(2);
      expect(updated?.versions[1].data).toEqual({ content: 'v2' });
    });

    it('does NOT create new version when content is identical', async () => {
      const data = { content: 'same content' };
      await manager.add({ id: 'test-1', type: 'text', data });

      const updated = await manager.update('test-1', { data });

      expect(updated?.current_version).toBe(1);
      expect(updated?.versions).toHaveLength(1);
    });

    it('updates description without creating new version', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'test' } });

      const updated = await manager.update('test-1', { description: 'New description' });

      expect(updated?.description).toBe('New description');
      expect(updated?.current_version).toBe(1);
      expect(updated?.versions).toHaveLength(1);
    });

    it('updates hidden without creating new version', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'test' }, hidden: false });

      const updated = await manager.update('test-1', { hidden: true });

      expect(updated?.hidden).toBe(true);
      expect(updated?.current_version).toBe(1);
    });

    it('returns undefined for non-existent attachment', async () => {
      await expect(manager.update('non-existent', { data: {} })).resolves.toBeUndefined();
    });

    it('marks state as dirty', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'v1' } });
      manager.markClean();

      await manager.update('test-1', { data: { content: 'v2' } });

      expect(manager.hasChanges()).toBe(true);
    });

    it('throws when updating invalid data for a built-in type', async () => {
      await manager.add({
        id: 'test-1',
        type: 'screen_context',
        data: { url: 'http://example.com' },
      });
      await expect(manager.update('test-1', { data: {} as any })).rejects.toThrow(
        'Invalid attachment data for type "screen_context"'
      );
    });
  });

  describe('delete()', () => {
    it('sets active to false', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'test' } });

      const result = manager.delete('test-1');
      const attachment = manager.getAttachmentRecord('test-1');

      expect(result).toBe(true);
      expect(attachment?.active).toBe(false);
    });

    it('returns false for already deleted attachment', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'test' } });
      manager.delete('test-1');

      const result = manager.delete('test-1');

      expect(result).toBe(false);
    });

    it('returns false for non-existent attachment', () => {
      expect(manager.delete('non-existent')).toBe(false);
    });

    it('marks state as dirty', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'test' } });
      manager.markClean();

      manager.delete('test-1');

      expect(manager.hasChanges()).toBe(true);
    });
  });

  describe('restore()', () => {
    it('sets active back to true', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'test' } });
      manager.delete('test-1');

      const result = manager.restore('test-1');
      const attachment = manager.getAttachmentRecord('test-1');

      expect(result).toBe(true);
      expect(attachment?.active).toBe(true);
    });

    it('returns false for already active attachment', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'test' } });

      const result = manager.restore('test-1');

      expect(result).toBe(false);
    });

    it('returns false for non-existent attachment', () => {
      expect(manager.restore('non-existent')).toBe(false);
    });

    it('marks state as dirty', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'test' } });
      manager.delete('test-1');
      manager.markClean();

      manager.restore('test-1');

      expect(manager.hasChanges()).toBe(true);
    });
  });

  describe('permanentDelete()', () => {
    it('removes attachment completely', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'test' } });

      const result = manager.permanentDelete('test-1');

      expect(result).toBe(true);
      expect(manager.getAttachmentRecord('test-1')).toBeUndefined();
      expect(manager.getAll()).toHaveLength(0);
    });

    it('returns false for non-existent attachment', () => {
      expect(manager.permanentDelete('non-existent')).toBe(false);
    });

    it('marks state as dirty', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'test' } });
      manager.markClean();

      manager.permanentDelete('test-1');

      expect(manager.hasChanges()).toBe(true);
    });
  });

  describe('rename()', () => {
    it('updates description without creating new version', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'test' } });

      const result = manager.rename('test-1', 'New Name');
      const attachment = manager.getAttachmentRecord('test-1');

      expect(result).toBe(true);
      expect(attachment?.description).toBe('New Name');
      expect(attachment?.current_version).toBe(1);
    });

    it('returns false for non-existent attachment', () => {
      expect(manager.rename('non-existent', 'Name')).toBe(false);
    });

    it('marks state as dirty', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'test' } });
      manager.markClean();

      manager.rename('test-1', 'New Name');

      expect(manager.hasChanges()).toBe(true);
    });
  });

  describe('getDiff()', () => {
    it('returns update diff when content changes', async () => {
      await manager.add({
        id: 'test-1',
        type: 'text',
        data: { content: 'v1' },
        description: 'Test',
      });
      await manager.update('test-1', { data: { content: 'v2' } });

      const diff = manager.getDiff('test-1', 1, 2);

      expect(diff?.change_type).toBe('update');
      expect(diff?.summary).toContain('Updated');
      expect(diff?.changed_fields).toContain('data');
    });

    it('returns undefined for non-existent attachment', () => {
      expect(manager.getDiff('non-existent', 1, 2)).toBeUndefined();
    });

    it('returns undefined for non-existent versions', async () => {
      await manager.add({ id: 'test-1', type: 'text', data: { content: 'v1' } });

      expect(manager.getDiff('test-1', 1, 99)).toBeUndefined();
    });
  });

  describe('resolveRefs()', () => {
    it('returns correct attachment versions', async () => {
      await manager.add({ id: 'att-1', type: 'text', data: { content: 'v1' } });
      await manager.update('att-1', { data: { content: 'v2' } });
      await manager.add({ id: 'att-2', type: 'esql', data: { query: 'SELECT *' } });

      const refs: AttachmentVersionRef[] = [
        { attachment_id: 'att-1', version: 1 },
        { attachment_id: 'att-2', version: 1 },
      ];

      const resolved = manager.resolveRefs(refs);

      expect(resolved).toHaveLength(2);
      expect(resolved[0].id).toBe('att-1');
      expect(resolved[0].version.data).toEqual({ content: 'v1' });
      expect(resolved[1].id).toBe('att-2');
      expect(resolved[1].version.data).toEqual({ query: 'SELECT *' });
    });

    it('skips non-existent attachments', async () => {
      await manager.add({ id: 'att-1', type: 'text', data: { content: 'test' } });

      const refs: AttachmentVersionRef[] = [
        { attachment_id: 'att-1', version: 1 },
        { attachment_id: 'non-existent', version: 1 },
      ];

      const resolved = manager.resolveRefs(refs);

      expect(resolved).toHaveLength(1);
      expect(resolved[0].id).toBe('att-1');
    });

    it('skips non-existent versions', async () => {
      await manager.add({ id: 'att-1', type: 'text', data: { content: 'test' } });

      const refs: AttachmentVersionRef[] = [{ attachment_id: 'att-1', version: 99 }];

      const resolved = manager.resolveRefs(refs);

      expect(resolved).toHaveLength(0);
    });

    it('includes active status in resolved refs', async () => {
      await manager.add({ id: 'att-1', type: 'text', data: { content: 'test' } });
      manager.delete('att-1');

      const refs: AttachmentVersionRef[] = [{ attachment_id: 'att-1', version: 1 }];

      const resolved = manager.resolveRefs(refs);

      expect(resolved[0].active).toBe(false);
    });
  });

  describe('add() with origin', () => {
    it('resolves content from origin at add time and stores origin', async () => {
      const attachment = await manager.add(
        {
          id: 'by-ref-1',
          type: 'by_ref',
          origin: 'a',
        },
        undefined,
        mockContext
      );

      // Content should be the resolved payload
      expect(attachment.versions[0].data).toEqual({ value: 'resolved-1' });
      // Origin should be stored on the attachment
      expect(attachment.origin).toEqual('a');
      expect(attachment.current_version).toBe(1);
    });

    it('reads resolved content directly without re-resolve', async () => {
      const attachment = await manager.add(
        {
          id: 'by-ref-2',
          type: 'by_ref',
          origin: 'a',
        },
        undefined,
        mockContext
      );

      // Change the resolve payload — should NOT affect future reads
      resolvedByRefPayload = { value: 'resolved-2' };

      const retrieved = manager.get(attachment.id);
      // Should still be the original resolved content
      expect(retrieved?.data.data).toEqual({ value: 'resolved-1' });
      // Version should not have changed
      expect(manager.getAttachmentRecord(attachment.id)?.current_version).toBe(1);
    });

    it('throws when origin is provided without resolve context', async () => {
      await expect(
        manager.add({
          id: 'by-ref-3',
          type: 'by_ref',
          origin: 'a',
        })
      ).rejects.toThrow('Resolve context is required');
    });

    it('throws when neither data nor origin is provided', async () => {
      await expect(
        manager.add({
          id: 'by-ref-4',
          type: 'text',
        } as any)
      ).rejects.toThrow('Either data or origin must be provided');
    });

    it('stores both data and origin when both are provided', async () => {
      const attachment = await manager.add({
        id: 'both-1',
        type: 'by_ref',
        data: { ref: 'custom-data' },
        origin: 'original-source',
      });

      expect(attachment.versions[0].data).toEqual({ ref: 'custom-data' });
      expect(attachment.origin).toEqual('original-source');
    });
  });

  describe('getTotalTokenEstimate()', () => {
    it('sums tokens from all active attachments', async () => {
      // Each attachment will have different estimated tokens based on content size
      await manager.add({ id: 'att-1', type: 'text', data: { content: 'short' } });
      await manager.add({ id: 'att-2', type: 'text', data: { content: 'a'.repeat(100) } });

      const total = manager.getTotalTokenEstimate();

      expect(total).toBeGreaterThan(0);
    });

    it('excludes deleted attachments', async () => {
      await manager.add({ id: 'att-1', type: 'text', data: { content: 'a'.repeat(100) } });
      await manager.add({ id: 'att-2', type: 'text', data: { content: 'b'.repeat(100) } });

      const totalBefore = manager.getTotalTokenEstimate();
      manager.delete('att-2');
      const totalAfter = manager.getTotalTokenEstimate();

      expect(totalAfter).toBeLessThan(totalBefore);
    });

    it('returns 0 for empty state', () => {
      expect(manager.getTotalTokenEstimate()).toBe(0);
    });
  });

  describe('hasChanges()', () => {
    it('returns false initially', () => {
      expect(manager.hasChanges()).toBe(false);
    });

    it('returns true after add', async () => {
      await manager.add({ type: 'text', data: { content: 'Test' } });
      expect(manager.hasChanges()).toBe(true);
    });

    it('returns true after update', async () => {
      await manager.add({ id: 'test', type: 'text', data: { content: 'v1' } });
      manager.markClean();

      await manager.update('test', { data: { content: 'v2' } });

      expect(manager.hasChanges()).toBe(true);
    });

    it('returns true after delete', async () => {
      await manager.add({ id: 'test', type: 'text', data: { content: 'Test' } });
      manager.markClean();

      manager.delete('test');

      expect(manager.hasChanges()).toBe(true);
    });
  });

  describe('markClean()', () => {
    it('resets the dirty flag', async () => {
      await manager.add({ type: 'text', data: { content: 'Test' } });
      expect(manager.hasChanges()).toBe(true);

      manager.markClean();

      expect(manager.hasChanges()).toBe(false);
    });
  });

  describe('change log', () => {
    it('records added with current_version 1 on add()', async () => {
      const created = await manager.add({ type: 'text', data: { content: 'a' } });
      expect(manager.drainChanges()).toEqual([
        { kind: 'added', attachment_id: created.id, attachment_type: 'text', current_version: 1 },
      ]);
    });

    it('drainChanges() clears the log', async () => {
      await manager.add({ type: 'text', data: { content: 'a' } });
      manager.drainChanges();
      expect(manager.drainChanges()).toEqual([]);
    });

    it('clearChanges() discards recorded changes', async () => {
      await manager.add({ type: 'text', data: { content: 'a' } });
      manager.clearChanges();
      expect(manager.drainChanges()).toEqual([]);
    });

    it('records updated with previous/current version when content changes', async () => {
      const created = await manager.add({ type: 'text', data: { content: 'a' } });
      manager.clearChanges();
      await manager.update(created.id, { data: { content: 'b' } });
      expect(manager.drainChanges()).toEqual([
        {
          kind: 'updated',
          attachment_id: created.id,
          attachment_type: 'text',
          previous_version: 1,
          current_version: 2,
        },
      ]);
    });

    it('records nothing on update() with identical content', async () => {
      const created = await manager.add({ type: 'text', data: { content: 'a' } });
      manager.clearChanges();
      await manager.update(created.id, { data: { content: 'a' } });
      expect(manager.drainChanges()).toEqual([]);
    });

    it('records nothing on metadata-only update()', async () => {
      const created = await manager.add({ type: 'text', data: { content: 'a' } });
      manager.clearChanges();
      await manager.update(created.id, { description: 'renamed', hidden: true, readonly: true });
      expect(manager.drainChanges()).toEqual([]);
    });

    it('records deleted with hard_delete false on soft delete()', async () => {
      const created = await manager.add({ type: 'text', data: { content: 'a' } });
      manager.clearChanges();
      manager.delete(created.id);
      expect(manager.drainChanges()).toEqual([
        { kind: 'deleted', attachment_id: created.id, attachment_type: 'text', hard_delete: false },
      ]);
    });

    it('records nothing when delete() targets an already inactive attachment', async () => {
      const created = await manager.add({ type: 'text', data: { content: 'a' } });
      manager.delete(created.id);
      manager.clearChanges();
      manager.delete(created.id);
      expect(manager.drainChanges()).toEqual([]);
    });

    it('records deleted with hard_delete true on permanentDelete() of an active attachment', async () => {
      const created = await manager.add({ type: 'text', data: { content: 'a' } });
      manager.clearChanges();
      manager.permanentDelete(created.id);
      expect(manager.drainChanges()).toEqual([
        { kind: 'deleted', attachment_id: created.id, attachment_type: 'text', hard_delete: true },
      ]);
    });

    it('records nothing on permanentDelete() of a tombstone', async () => {
      const created = await manager.add({ type: 'text', data: { content: 'a' } });
      manager.delete(created.id);
      manager.clearChanges();
      manager.permanentDelete(created.id);
      expect(manager.drainChanges()).toEqual([]);
    });

    it('records restored on restore(), and nothing on rename() and updateOrigin()', async () => {
      const created = await manager.add({ type: 'text', data: { content: 'a' }, description: 'd' });
      manager.delete(created.id);
      manager.clearChanges();
      manager.restore(created.id);
      manager.rename(created.id, 'new name');
      await manager.updateOrigin(created.id, 'origin-1');
      expect(manager.drainChanges()).toEqual([
        {
          kind: 'restored',
          attachment_id: created.id,
          attachment_type: 'text',
          current_version: 1,
          description: 'd',
        },
      ]);
    });

    it('flags changes of hidden attachments instead of skipping them', async () => {
      const hidden = await manager.add({ type: 'text', data: { content: 'a' }, hidden: true });
      await manager.update(hidden.id, { data: { content: 'b' } });
      manager.delete(hidden.id);
      expect(manager.drainChanges()).toEqual([
        {
          kind: 'added',
          attachment_id: hidden.id,
          attachment_type: 'text',
          current_version: 1,
          hidden: true,
        },
        {
          kind: 'updated',
          attachment_id: hidden.id,
          attachment_type: 'text',
          previous_version: 1,
          current_version: 2,
          hidden: true,
        },
        {
          kind: 'deleted',
          attachment_id: hidden.id,
          attachment_type: 'text',
          hard_delete: false,
          hidden: true,
        },
      ]);
    });

    it('snapshots the description set in the same update as the content', async () => {
      const created = await manager.add({
        type: 'text',
        data: { content: 'a' },
        description: 'old',
      });
      manager.clearChanges();
      await manager.update(created.id, { data: { content: 'b' }, description: 'new' });
      expect(manager.drainChanges()).toEqual([
        expect.objectContaining({ kind: 'updated', description: 'new' }),
      ]);
    });

    it('never puts a description on a deletion', async () => {
      const created = await manager.add({ type: 'text', data: { content: 'a' }, description: 'd' });
      manager.clearChanges();
      manager.delete(created.id);
      expect(manager.drainChanges()[0]).not.toHaveProperty('description');
    });

    it('stamps the tool call id on changes recorded through forToolCall, over shared state', async () => {
      const view = manager.forToolCall('call-1');
      const created = await view.add({ type: 'text', data: { content: 'a' } });
      await manager.update(created.id, { data: { content: 'b' } });
      expect(manager.getAttachmentRecord(created.id)?.current_version).toBe(2);
      expect(view.hasChanges()).toBe(true);
      expect(manager.drainChanges().map((change) => change.tool_call_id)).toEqual([
        'call-1',
        undefined,
      ]);
    });

    it('records one change per mutation when a call adds then updates the same attachment', async () => {
      const view = manager.forToolCall('call-1');
      const created = await view.add({ type: 'text', data: { content: 'a' } });
      await view.update(created.id, { data: { content: 'b' } });
      expect(manager.drainChanges().map((change) => [change.kind, change.tool_call_id])).toEqual([
        ['added', 'call-1'],
        ['updated', 'call-1'],
      ]);
    });

    it('drains only the changes matching the filter and keeps the rest in order', async () => {
      await manager.forToolCall('call-1').add({ id: 'a', type: 'text', data: { content: 'a' } });
      await manager.forToolCall('call-2').add({ id: 'b', type: 'text', data: { content: 'b' } });
      await manager.add({ id: 'c', type: 'text', data: { content: 'c' } });
      expect(
        manager
          .drainChanges((change) => change.tool_call_id === 'call-2')
          .map((c) => c.attachment_id)
      ).toEqual(['b']);
      expect(manager.drainChanges().map((c) => c.attachment_id)).toEqual(['a', 'c']);
    });

    it('preserves insertion order across mixed mutations', async () => {
      const a = await manager.add({ type: 'text', data: { content: 'a' } });
      await manager.update(a.id, { data: { content: 'b' } });
      manager.delete(a.id);
      expect(manager.drainChanges().map((c) => c.kind)).toEqual(['added', 'updated', 'deleted']);
    });

    it('records a change if the update also unhides the attachment', async () => {
      const created = await manager.add({ type: 'text', data: { content: 'a' }, hidden: true });
      manager.clearChanges();
      await manager.update(created.id, { hidden: false, data: { content: 'b' } });
      expect(manager.drainChanges()).toEqual([
        {
          kind: 'updated',
          attachment_id: created.id,
          attachment_type: 'text',
          previous_version: 1,
          current_version: 2,
        },
      ]);
    });
  });

  describe('evaluateStalenessForActiveAttachments()', () => {
    beforeEach(() => {
      isStaleResult = false;
      resolvedStalePayload = { fresh: true };
    });

    it('returns is_stale: false for attachments without origin', async () => {
      await manager.add({ id: 'att-1', type: 'text', data: { content: 'hello' } });

      const results = await manager.evaluateStalenessForActiveAttachments(mockContext);

      expect(results).toHaveLength(1);
      expect(results[0]).toEqual({ id: 'att-1', is_stale: false });
    });

    it('returns is_stale: false when isStale returns false', async () => {
      isStaleResult = false;
      await manager.add(
        { id: 'att-1', type: 'staleable', origin: 'origin-a' },
        undefined,
        mockContext
      );

      const results = await manager.evaluateStalenessForActiveAttachments(mockContext);

      expect(results).toHaveLength(1);
      expect(results[0]).toEqual({ id: 'att-1', is_stale: false });
    });

    it('returns stale result with resolved data when isStale returns true', async () => {
      isStaleResult = true;
      resolvedStalePayload = { updated: 'data' };
      await manager.add(
        { id: 'att-1', type: 'staleable', origin: 'origin-a' },
        undefined,
        mockContext
      );

      const results = await manager.evaluateStalenessForActiveAttachments(mockContext);

      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({
        id: 'att-1',
        is_stale: true,
        type: 'staleable',
        origin: 'origin-a',
        data: { updated: 'data' },
      });
    });

    it('returns is_stale: false when isStale is true but resolve returns undefined', async () => {
      // Add with data so the initial add succeeds, then set origin manually
      await manager.add({ id: 'att-1', type: 'staleable', data: { content: 'x' } as any });
      await manager.updateOrigin('att-1', 'origin-a');

      // Now configure: isStale=true but resolve returns undefined
      isStaleResult = true;
      resolvedStalePayload = undefined;

      const results = await manager.evaluateStalenessForActiveAttachments(mockContext);

      expect(results[0]).toEqual({ id: 'att-1', is_stale: false });
    });

    it('returns is_stale: false when type has no resolve function', async () => {
      await manager.add(
        { id: 'att-1', type: 'staleable_no_resolve', data: { content: 'x' } as any },
        undefined
      );
      // Manually set origin since we added with data (no resolve call)
      await manager.updateOrigin('att-1', 'origin-a');

      const results = await manager.evaluateStalenessForActiveAttachments(mockContext);

      expect(results[0]).toEqual({ id: 'att-1', is_stale: false });
    });

    it('skips deleted attachments', async () => {
      isStaleResult = true;
      resolvedStalePayload = { updated: 'data' };
      await manager.add(
        { id: 'att-1', type: 'staleable', origin: 'origin-a' },
        undefined,
        mockContext
      );
      manager.delete('att-1');

      const results = await manager.evaluateStalenessForActiveAttachments(mockContext);

      expect(results).toHaveLength(0);
    });

    it('handles mix of stale and fresh attachments', async () => {
      resolvedStalePayload = { new: 'content' };

      // Add both with data; set origin manually so add() never calls resolve
      await manager.add({ id: 'att-fresh', type: 'staleable', data: { content: 'x' } as any });
      await manager.updateOrigin('att-fresh', 'origin-fresh');

      await manager.add({ id: 'att-stale', type: 'staleable', data: { content: 'x' } as any });
      await manager.updateOrigin('att-stale', 'origin-stale');

      await manager.add({ id: 'att-plain', type: 'text', data: { content: 'plain' } });

      // Use a per-attachment isStale: only 'att-stale' is stale
      const customManager = createAttachmentStateManager(manager.getAll(), {
        getTypeDefinition: (type) => {
          if (type === 'staleable') {
            return {
              id: 'staleable',
              validate: (input: unknown) => ({ valid: true, data: input as any }),
              format: () => ({ getRepresentation: () => ({ type: 'text', value: '' }) }),
              resolve: async () => resolvedStalePayload,
              isStale: async (attachment: any) => attachment.id === 'att-stale',
            } as any;
          }
          return getTypeDefinition(type);
        },
      });

      const results = await customManager.evaluateStalenessForActiveAttachments(mockContext);

      expect(results).toHaveLength(3);
      expect(results.find((r) => r.id === 'att-fresh')?.is_stale).toBe(false);
      expect(results.find((r) => r.id === 'att-stale')?.is_stale).toBe(true);
      expect(results.find((r) => r.id === 'att-plain')?.is_stale).toBe(false);
    });

    it('returns per-attachment error when isStale throws and still evaluates other attachments', async () => {
      await manager.add({ id: 'att-ok', type: 'staleable', data: { content: 'x' } as any });
      await manager.updateOrigin('att-ok', 'origin-ok');

      await manager.add({ id: 'att-bad', type: 'staleable', data: { content: 'x' } as any });
      await manager.updateOrigin('att-bad', 'origin-bad');

      const customManager = createAttachmentStateManager(manager.getAll(), {
        getTypeDefinition: (type) => {
          if (type === 'staleable') {
            return {
              id: 'staleable',
              validate: (input: unknown) => ({ valid: true, data: input as any }),
              format: () => ({ getRepresentation: () => ({ type: 'text', value: '' }) }),
              resolve: async () => ({ ok: true }),
              isStale: async (attachment: any) => {
                if (attachment.id === 'att-bad') {
                  throw new Error('stale check failed');
                }
                return false;
              },
            } as any;
          }
          return getTypeDefinition(type);
        },
      });

      const results = await customManager.evaluateStalenessForActiveAttachments(mockContext);

      expect(results).toHaveLength(2);
      expect(results.find((r) => r.id === 'att-ok')).toEqual({ id: 'att-ok', is_stale: false });
      expect(results.find((r) => r.id === 'att-bad')).toEqual({
        id: 'att-bad',
        is_stale: false,
        error: 'stale check failed',
      });
    });
  });

  describe('updateOrigin()', () => {
    it('sets origin and origin_snapshot_at on an existing attachment', async () => {
      await manager.add({ id: 'att-1', type: 'text', data: { content: 'test' } });

      const result = await manager.updateOrigin('att-1', 'new-origin');
      const record = manager.getAttachmentRecord('att-1');

      expect(result).toBe(true);
      expect(record?.origin).toBe('new-origin');
      expect(record?.origin_snapshot_at).toBeDefined();
    });

    it('returns false for non-existent attachment', async () => {
      const result = await manager.updateOrigin('non-existent', 'origin');
      expect(result).toBe(false);
    });

    it('returns false for deleted attachment', async () => {
      await manager.add({ id: 'att-1', type: 'text', data: { content: 'test' } });
      manager.delete('att-1');

      const result = await manager.updateOrigin('att-1', 'new-origin');

      expect(result).toBe(false);
    });
  });

  describe('initialization with existing attachments', () => {
    it('preserves initial attachments', () => {
      const initial: VersionedAttachment[] = [
        createTestAttachment({ id: 'existing-1' }),
        createTestAttachment({ id: 'existing-2' }),
      ];

      const mgr = createAttachmentStateManager(initial, { getTypeDefinition });

      expect(mgr.getAll()).toHaveLength(2);
      expect(mgr.getAttachmentRecord('existing-1')).toBeDefined();
      expect(mgr.getAttachmentRecord('existing-2')).toBeDefined();
    });

    it('deep clones initial attachments to avoid mutation', () => {
      const initial: VersionedAttachment[] = [createTestAttachment({ id: 'test-1' })];

      const mgr = createAttachmentStateManager(initial, { getTypeDefinition });

      // Mutate original
      initial[0].description = 'mutated';

      // Manager should not be affected
      expect(mgr.getAttachmentRecord('test-1')?.description).toBeUndefined();
    });

    it('starts clean (no changes) when initialized', () => {
      const initial: VersionedAttachment[] = [createTestAttachment()];

      const mgr = createAttachmentStateManager(initial, { getTypeDefinition });

      expect(mgr.hasChanges()).toBe(false);
    });
  });

  describe('with parent attachments', () => {
    const parentAttachment: VersionedAttachment = {
      id: 'parent-1',
      type: 'text',
      active: true,
      description: 'Parent notes',
      current_version: 2,
      versions: [
        {
          version: 1,
          data: { content: 'parent v1' },
          created_at: '2026-01-01T00:00:00.000Z',
          content_hash: 'hash-v1',
          estimated_tokens: 10,
        },
        {
          version: 2,
          data: { content: 'parent v2' },
          created_at: '2026-01-02T00:00:00.000Z',
          content_hash: 'hash-v2',
          estimated_tokens: 10,
        },
      ],
    };

    const createThreadManager = (
      parentConversationAttachments: VersionedAttachment[] = [parentAttachment]
    ) => createAttachmentStateManager([], { getTypeDefinition, parentConversationAttachments });

    it("reads the parent's attachments", () => {
      const mgr = createThreadManager();

      expect(mgr.get('parent-1')?.data.data).toEqual({ content: 'parent v2' });
      expect(mgr.get('parent-1', { version: 1 })?.data.data).toEqual({ content: 'parent v1' });
      expect(mgr.getDiff('parent-1', 1, 2)?.change_type).toBe('update');
      expect(mgr.resolveRefs([{ attachment_id: 'parent-1', version: 1 }])).toEqual([
        expect.objectContaining({
          id: 'parent-1',
          version: expect.objectContaining({ data: { content: 'parent v1' } }),
        }),
      ]);
      expect(mgr.forToolCall('call-1').get('parent-1')?.data.data).toEqual({
        content: 'parent v2',
      });
    });

    it('keeps them out of what the thread holds', () => {
      const mgr = createThreadManager();

      expect(mgr.getAll()).toEqual([]);
      expect(mgr.getActive()).toEqual([]);
      expect(mgr.getAttachmentRecord('parent-1')).toBeUndefined();
      expect(mgr.getTotalTokenEstimate()).toBe(0);
      expect(mgr.hasChanges()).toBe(false);
    });

    it('exposes them as read-only records, skipping the deleted ones in the active list', () => {
      const mgr = createThreadManager([
        parentAttachment,
        { ...parentAttachment, id: 'parent-deleted', active: false },
      ]);

      expect(
        mgr.getAttachmentRecord('parent-1', { includeParentConversation: true })
      ).toMatchObject({ id: 'parent-1', readonly: true });
      expect(
        mgr.getAttachmentRecord('parent-deleted', { includeParentConversation: true })
      ).toMatchObject({ active: false });
      expect(mgr.getActive({ includeParentConversation: true }).map(({ id }) => id)).toEqual([
        'parent-1',
      ]);
      expect(mgr.getAll({ includeParentConversation: true }).map(({ id }) => id)).toEqual([
        'parent-1',
        'parent-deleted',
      ]);
    });

    it('refuses every write to them', async () => {
      const mgr = createThreadManager();
      const readOnly = /belongs to the parent conversation and is read-only/;

      await expect(mgr.update('parent-1', { data: { content: 'changed' } })).rejects.toThrow(
        readOnly
      );
      await expect(mgr.updateOrigin('parent-1', 'origin')).rejects.toThrow(readOnly);
      expect(() => mgr.delete('parent-1')).toThrow(readOnly);
      expect(() => mgr.restore('parent-1')).toThrow(readOnly);
      expect(() => mgr.permanentDelete('parent-1')).toThrow(readOnly);
      expect(() => mgr.rename('parent-1', 'Renamed')).toThrow(readOnly);

      expect(
        mgr.getAttachmentRecord('parent-1', { includeParentConversation: true })
      ).toMatchObject({ description: 'Parent notes', current_version: 2 });
      expect(mgr.getAll()).toEqual([]);
      expect(mgr.hasChanges()).toBe(false);
    });

    it("prefers the thread's own attachment when the id is in both", async () => {
      const mgr = createThreadManager();

      await mgr.add({ id: 'parent-1', type: 'text', data: { content: 'thread' } });

      expect(mgr.get('parent-1')?.data.data).toEqual({ content: 'thread' });
      expect(mgr.getAll().map(({ id }) => id)).toEqual(['parent-1']);
      expect(mgr.getAttachmentRecord('parent-1', { includeParentConversation: true })).toBe(
        mgr.getAttachmentRecord('parent-1')
      );
      expect(mgr.getAll({ includeParentConversation: true })).toEqual(mgr.getAll());
    });

    it('does not mutate the attachments it was given', () => {
      const parentConversationAttachments = [structuredClone(parentAttachment)];

      createThreadManager(parentConversationAttachments);

      expect(parentConversationAttachments).toEqual([parentAttachment]);
    });
  });
});

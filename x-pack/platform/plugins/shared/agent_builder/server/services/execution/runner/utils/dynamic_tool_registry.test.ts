/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { ToolOrigin, ToolType } from '@kbn/agent-builder-common';
import type { ExecutableToolWithOrigin } from '@kbn/agent-builder-server/runner/tool_manager';
import { DynamicToolRegistry } from './dynamic_tool_registry';

const createTool = (
  id: string,
  overrides: Partial<ExecutableToolWithOrigin> = {}
): ExecutableToolWithOrigin => ({
  id,
  type: ToolType.builtin,
  origin: ToolOrigin.registry,
  description: `Description of ${id}`,
  tags: [],
  configuration: {},
  readonly: true,
  experimental: false,
  getSchema: () => z.object({}),
  execute: jest.fn(),
  ...overrides,
});

describe('DynamicToolRegistry', () => {
  let registry: DynamicToolRegistry;

  beforeEach(() => {
    registry = new DynamicToolRegistry();
  });

  it('starts empty', () => {
    expect(registry.list()).toEqual([]);
    expect(registry.ids()).toEqual([]);
    expect(registry.has('a')).toBe(false);
    expect(registry.get('a')).toBeUndefined();
  });

  it('registers tools by id', () => {
    const a = createTool('a');
    const b = createTool('b');
    registry.register([a, b]);

    expect(registry.ids()).toEqual(['a', 'b']);
    expect(registry.list()).toEqual([a, b]);
    expect(registry.has('a')).toBe(true);
    expect(registry.get('b')).toBe(b);
  });

  it('replaces an entry when the same id is registered again', () => {
    const first = createTool('a', { description: 'first' });
    const second = createTool('a', { description: 'second' });
    registry.register([first]);
    expect(registry.get('a')).toBe(first);

    registry.register([second]);
    expect(registry.get('a')).toBe(second);
    expect(registry.list()).toHaveLength(1);
  });

  it('unregisters tools by id, ignoring unknown ids', () => {
    const a = createTool('a');
    const b = createTool('b');
    registry.register([a, b]);

    registry.unregister(undefined, ['a', 'unknown']);

    expect(registry.ids()).toEqual(['b']);
    expect(registry.has('a')).toBe(false);
    expect(registry.get('b')).toBe(b);
  });

  describe('an id provided by two sources', () => {
    const fromSkill = createTool('a', { description: 'from a skill' });
    const fromAttachment = createTool('a', { description: 'from an attachment' });
    const skillTool = { ...fromSkill, source: 'skills' as const };
    const attachmentTool = { ...fromAttachment, source: 'attachments' as const };

    it('has the tool of the source that registered it last, listed once', () => {
      registry.register([skillTool]);
      registry.register([attachmentTool]);

      expect(registry.get('a')).toBe(attachmentTool);
      expect(registry.list()).toEqual([attachmentTool]);
      expect(registry.ids()).toEqual(['a']);
    });

    it('has the tool of a source that registers it again', () => {
      registry.register([skillTool]);
      registry.register([attachmentTool]);

      registry.register([skillTool]);

      expect(registry.get('a')).toBe(skillTool);
      expect(registry.list()).toEqual([skillTool]);
    });

    it('lists the entry of each source', () => {
      const b = createTool('b');
      registry.register([skillTool, b]);
      registry.register([attachmentTool]);

      expect(registry.listEntries()).toEqual([skillTool, b, attachmentTool]);
    });

    it('has the tool of the other source once one no longer provides it', () => {
      registry.register([skillTool]);
      registry.register([attachmentTool]);

      registry.replace('attachments', []);

      expect(registry.get('a')).toBe(skillTool);
      expect(registry.list()).toEqual([skillTool]);
    });

    it('keeps its tool when a source that does not have it last no longer provides it', () => {
      registry.register([skillTool]);
      registry.register([attachmentTool]);

      registry.replace('skills', []);

      expect(registry.get('a')).toBe(attachmentTool);
    });

    it('is removed once no source provides it', () => {
      registry.register([skillTool]);
      registry.register([attachmentTool]);

      registry.replace('attachments', []);
      registry.replace('skills', []);

      expect(registry.has('a')).toBe(false);
      expect(registry.list()).toEqual([]);
    });

    it('has the tool of the other source once the entry of one is unregistered', () => {
      registry.register([skillTool]);
      registry.register([attachmentTool]);

      registry.unregister('attachments', ['a', 'unknown']);

      expect(registry.get('a')).toBe(skillTool);
      expect(registry.listEntries()).toEqual([skillTool]);
    });

    it('is removed once the entry of each source is unregistered', () => {
      registry.register([skillTool]);
      registry.register([attachmentTool]);

      registry.unregister('attachments', ['a']);
      registry.unregister('skills', ['a']);

      expect(registry.has('a')).toBe(false);
      expect(registry.listEntries()).toEqual([]);
    });

    it('has the tool of a source that replaces its tools, which drops the ones it had', () => {
      const dropped = { ...createTool('dropped'), source: 'skills' as const };
      const added = { ...createTool('added'), source: 'skills' as const };
      registry.register([skillTool, dropped]);
      registry.register([attachmentTool]);

      registry.replace('skills', [skillTool, added]);

      expect(registry.get('a')).toBe(skillTool);
      expect(registry.has('dropped')).toBe(false);
      expect(registry.listEntries()).toEqual([attachmentTool, skillTool, added]);
    });

    it('treats tools without a source as the tools of one source', () => {
      const unsourced = createTool('a', { description: 'no source' });
      registry.register([unsourced]);
      registry.register([attachmentTool]);

      registry.replace('attachments', []);
      expect(registry.get('a')).toBe(unsourced);
      registry.replace(undefined, []);

      expect(registry.has('a')).toBe(false);
    });
  });
});

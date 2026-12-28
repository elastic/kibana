/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { useCommandMenuAnchor } from './use_command_menu_anchor';
import * as cursorRect from './cursor_rect';
import { CommandId } from './types';
import type { CommandDefinition, CommandMatchResult } from './types';

const mockCommandDefinition = {
  id: CommandId.Skill,
  scheme: 'skill://',
  sequence: '/',
  name: 'Skill',
} as CommandDefinition;

const activeMatch = (commandStartOffset: number): CommandMatchResult => ({
  isActive: true,
  hasVisibleContent: true,
  activeCommand: {
    command: mockCommandDefinition,
    commandStartOffset,
    isAtStart: commandStartOffset === 0,
    query: '',
  },
});

const inactiveMatch: CommandMatchResult = {
  isActive: false,
  hasVisibleContent: false,
  activeCommand: null,
};

const TestHarness = ({ commandMatch }: { commandMatch: CommandMatchResult }) => {
  const editorRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const anchorPosition = useCommandMenuAnchor({ commandMatch, editorRef, containerRef });

  return (
    <div ref={containerRef} data-test-subj="container">
      <div ref={editorRef} />
      <div
        data-test-subj="anchor"
        data-left={anchorPosition?.left ?? ''}
        data-top={anchorPosition?.top ?? ''}
      />
    </div>
  );
};

describe('useCommandMenuAnchor', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('computes updated anchor coordinates synchronously before paint under createRoot', () => {
    const getRectSpy = jest
      .spyOn(cursorRect, 'getRectAtOffset')
      .mockImplementation((_el, offset) => {
        if (offset === 0) {
          return { left: 110, top: 220 } as DOMRect;
        }
        return { left: 260, top: 245 } as DOMRect;
      });
    jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ left: 100, top: 200 } as DOMRect);

    const prevActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
      .IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      flushSync(() => {
        root.render(<TestHarness commandMatch={activeMatch(0)} />);
      });

      const anchor = container.querySelector('[data-test-subj="anchor"]')!;
      expect(anchor.getAttribute('data-left')).toBe('10');
      expect(anchor.getAttribute('data-top')).toBe('20');

      flushSync(() => {
        root.render(<TestHarness commandMatch={inactiveMatch} />);
      });
      expect(anchor.getAttribute('data-left')).toBe('10');
      expect(anchor.getAttribute('data-top')).toBe('20');

      // Reopening at a new offset must update synchronously before paint rather than
      // flashing the previous anchor position until passive effects flush.
      flushSync(() => {
        root.render(<TestHarness commandMatch={activeMatch(12)} />);
      });

      expect(getRectSpy).toHaveBeenCalledWith(expect.any(HTMLDivElement), 12);
      expect(anchor.getAttribute('data-left')).toBe('160');
      expect(anchor.getAttribute('data-top')).toBe('45');
    } finally {
      flushSync(() => {
        root.unmount();
      });
      container.remove();
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    }
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiTheme } from '@elastic/eui';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { monaco } from '@kbn/code-editor';
import { loadTypeIconMasks } from '@kbn/workflows-ui';
import {
  getReferenceChipEditorCss,
  useReferenceDecorations,
  useReferenceIconMasks,
} from './use_reference_decorations';
import { findReferenceTokens } from '../lib/reference_tokens';
import { createFakeMonacoEditor } from '../test_utils/fake_monaco_editor';

jest.mock('@kbn/code-editor', () => ({
  monaco: { editor: { InjectedTextCursorStops: { None: 3 } } },
}));
jest.mock('@kbn/workflows-ui', () => ({
  loadTypeIconMasks: jest.fn(),
  getWorkflowsEditorSelectionColor: jest.fn(() => '#0b64dd1a'),
}));

type Editor = monaco.editor.IStandaloneCodeEditor;

const draw = (editor: Editor | null, text: string) =>
  renderHook(
    (props: { editor: Editor | null; text: string }) =>
      useReferenceDecorations(props.editor, props.text, findReferenceTokens(props.text)),
    { initialProps: { editor, text } }
  );

describe('useReferenceDecorations', () => {
  it('draws one chip as an icon slot plus the opening delimiter, the expression and the closing delimiter', () => {
    const text = 'Hi {{ a }}';
    const fake = createFakeMonacoEditor(text);
    draw(fake.editor, text);

    expect(fake.collections).toHaveLength(1);
    const [icon, start, mid, end] = fake.collections[0].decorations;

    // The icon is injected text on an empty range at the start of the token.
    expect(icon.range).toEqual({
      startLineNumber: 1,
      startColumn: 4,
      endLineNumber: 1,
      endColumn: 4,
    });
    expect(icon.options).toEqual({
      showIfCollapsed: true,
      before: {
        content: '  ',
        inlineClassName:
          'workflowRefChipIcon workflowRefChipIcon--neutral workflowRefChipIcon--unknown',
        cursorStops: 3,
      },
    });

    // The three text parts are adjacent and cover the token exactly.
    expect(start.range).toEqual({
      startLineNumber: 1,
      startColumn: 4,
      endLineNumber: 1,
      endColumn: 6,
    });
    expect(mid.range).toEqual({
      startLineNumber: 1,
      startColumn: 6,
      endLineNumber: 1,
      endColumn: 9,
    });
    expect(end.range).toEqual({
      startLineNumber: 1,
      startColumn: 9,
      endLineNumber: 1,
      endColumn: 11,
    });
    expect(start.options.inlineClassName).toBe(
      'workflowRefChip workflowRefChip--start workflowRefChip--neutral'
    );
    expect(mid.options.inlineClassName).toBe(
      'workflowRefChip workflowRefChip--mid workflowRefChip--neutral'
    );
    expect(end.options.inlineClassName).toBe(
      'workflowRefChip workflowRefChip--end workflowRefChip--neutral'
    );
  });

  it('puts the hover on the expression only', () => {
    const text = '{{ a }}';
    const fake = createFakeMonacoEditor(text);
    draw(fake.editor, text);
    const [, start, mid, end] = fake.collections[0].decorations;
    expect(mid.options.hoverMessage).toEqual({ value: 'unknown · written as text' });
    expect(start.options.hoverMessage).toBeUndefined();
    expect(end.options.hoverMessage).toBeUndefined();
  });

  it('counts the three-character opening delimiter of the value form', () => {
    const text = '${{ a }}';
    const fake = createFakeMonacoEditor(text);
    draw(fake.editor, text);
    const [icon, start, mid] = fake.collections[0].decorations;
    expect(icon.range.startColumn).toBe(1);
    expect(start.range).toMatchObject({ startColumn: 1, endColumn: 4 });
    expect(mid.range).toMatchObject({ startColumn: 4, endColumn: 7 });
  });

  it('uses the warning tone for a value form inside a sentence', () => {
    const text = 'Hi ${{ a }}';
    const fake = createFakeMonacoEditor(text);
    draw(fake.editor, text);
    const classNames = fake.collections[0].decorations.map(
      ({ options }) => options.inlineClassName ?? options.before?.inlineClassName
    );
    expect(classNames.every((name) => name?.includes('--warning'))).toBe(true);
  });

  it('draws four decorations per token, on the right lines', () => {
    const text = '{{ a }}\n{{ b }}';
    const fake = createFakeMonacoEditor(text);
    draw(fake.editor, text);
    const { decorations } = fake.collections[0];
    expect(decorations).toHaveLength(8);
    expect(decorations[4].range).toMatchObject({ startLineNumber: 2, startColumn: 1 });
  });

  it('draws nothing for text without references', () => {
    const fake = createFakeMonacoEditor('plain');
    draw(fake.editor, 'plain');
    expect(fake.collections).toHaveLength(1);
    expect(fake.collections[0].decorations).toEqual([]);
  });

  it('waits until the editor model holds the same text', () => {
    const fake = createFakeMonacoEditor('stale');
    const { rerender } = draw(fake.editor, '{{ a }}');
    expect(fake.collections).toHaveLength(0);

    fake.setText('{{ a }}');
    rerender({ editor: fake.editor, text: '{{ a }}' });
    expect(fake.collections).toHaveLength(1);
  });

  it('draws nothing while there is no editor, then draws once it mounts', () => {
    const fake = createFakeMonacoEditor('{{ a }}');
    const { rerender } = draw(null, '{{ a }}');
    expect(fake.collections).toHaveLength(0);

    rerender({ editor: fake.editor, text: '{{ a }}' });
    expect(fake.collections).toHaveLength(1);
  });

  it('draws nothing when the editor has no model', () => {
    const fake = createFakeMonacoEditor('{{ a }}', { withModel: false });
    draw(fake.editor, '{{ a }}');
    expect(fake.collections).toHaveLength(0);
  });

  it('replaces the chips when the text changes', () => {
    const fake = createFakeMonacoEditor('{{ a }}');
    const { rerender } = draw(fake.editor, '{{ a }}');

    fake.setText('{{ a }} {{ b }}');
    rerender({ editor: fake.editor, text: '{{ a }} {{ b }}' });

    expect(fake.collections).toHaveLength(2);
    expect(fake.collections[0].isCleared()).toBe(true);
    expect(fake.collections[1].isCleared()).toBe(false);
    expect(fake.collections[1].decorations).toHaveLength(8);
  });

  describe('with a selection', () => {
    // `Hi {{ a }}`: the opening delimiter is [3, 5), the expression [5, 8), the closing one [8, 10).
    const text = 'Hi {{ a }}';
    const last = (fake: ReturnType<typeof createFakeMonacoEditor>) =>
      fake.collections[fake.collections.length - 1].decorations;
    /** What each decoration of the chip is, and whether the selection covers it. */
    const describeParts = (decorations: readonly monaco.editor.IModelDeltaDecoration[]) =>
      decorations.map(({ range, options }) => {
        const name = options.inlineClassName ?? options.before?.inlineClassName ?? '';
        return `${range.startColumn - 1}-${range.endColumn - 1}${name.includes('--selected') ? ' selected' : ''}`;
      });
    const select = (fake: ReturnType<typeof createFakeMonacoEditor>, from: number, to: number) =>
      act(() => fake.selectRange(from, to));

    it('lights only the selected part of the expression, and splits it at the edges', () => {
      const fake = createFakeMonacoEditor(text);
      draw(fake.editor, text);
      select(fake, 6, 7);
      expect(describeParts(last(fake))).toEqual([
        '3-3',
        '3-5',
        '5-6',
        '6-7 selected',
        '7-8',
        '8-10',
      ]);
    });

    it('lights the icon and the opening delimiter whole when the selection reaches into the chip from the left', () => {
      const fake = createFakeMonacoEditor(text);
      draw(fake.editor, text);
      select(fake, 1, 6);
      expect(describeParts(last(fake))).toEqual([
        '3-3 selected',
        '3-5 selected',
        '5-6 selected',
        '6-8',
        '8-10',
      ]);
    });

    it('lights the whole chip when it is all selected', () => {
      const fake = createFakeMonacoEditor(text);
      draw(fake.editor, text);
      select(fake, 3, 10);
      expect(describeParts(last(fake))).toEqual([
        '3-3 selected',
        '3-5 selected',
        '5-8 selected',
        '8-10 selected',
      ]);
    });

    it('lights a closing delimiter whole for one selected character of it, and not the icon', () => {
      const fake = createFakeMonacoEditor(text);
      draw(fake.editor, text);
      select(fake, 9, 10);
      expect(describeParts(last(fake))).toEqual(['3-3', '3-5', '5-8', '8-10 selected']);
    });

    it('lights nothing when the selection does not touch the chip', () => {
      const fake = createFakeMonacoEditor(text);
      draw(fake.editor, text);
      select(fake, 0, 2);
      expect(describeParts(last(fake))).toEqual(['3-3', '3-5', '5-8', '8-10']);
    });

    it('lights every chip a selection covers, and the expression of each by its own edges', () => {
      const both = '{{ a }} {{ b }}';
      const fake = createFakeMonacoEditor(both);
      draw(fake.editor, both);
      select(fake, 5, 11);
      expect(describeParts(last(fake))).toEqual([
        '0-0',
        '0-2',
        '2-5',
        '5-7 selected',
        '8-8 selected',
        '8-10 selected',
        '10-11 selected',
        '11-13',
        '13-15',
      ]);
    });

    it('goes back to the plain chip once the selection is gone', () => {
      const fake = createFakeMonacoEditor(text);
      draw(fake.editor, text);
      select(fake, 6, 7);
      select(fake, 6, 6);
      expect(describeParts(last(fake))).toEqual(['3-3', '3-5', '5-8', '8-10']);
    });

    it('does not draw again for a caret that moves without selecting', () => {
      const fake = createFakeMonacoEditor(text);
      draw(fake.editor, text);
      expect(fake.collections).toHaveLength(1);
      select(fake, 6, 6);
      expect(fake.collections).toHaveLength(1);
    });

    it('stops listening to the selection on unmount', () => {
      const fake = createFakeMonacoEditor(text);
      const { unmount } = draw(fake.editor, text);
      expect(fake.listenerCount()).toBe(1);
      unmount();
      expect(fake.listenerCount()).toBe(0);
    });
  });

  it('clears the chips on unmount', () => {
    const fake = createFakeMonacoEditor('{{ a }}');
    const { unmount } = draw(fake.editor, '{{ a }}');
    unmount();
    expect(fake.collections[0].isCleared()).toBe(true);
  });
});

describe('useReferenceIconMasks', () => {
  const load = loadTypeIconMasks as jest.Mock;

  afterEach(() => load.mockReset());

  it('is empty until the icon chunks resolve, then holds the masks', async () => {
    load.mockResolvedValue({ string: 'data:string' });
    const { result } = renderHook(() => useReferenceIconMasks());
    expect(result.current).toEqual({});
    await waitFor(() => expect(result.current).toEqual({ string: 'data:string' }));
  });

  it('stays empty when nothing was loaded', async () => {
    load.mockResolvedValue({});
    const { result } = renderHook(() => useReferenceIconMasks());
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toEqual({});
  });

  it('ignores masks that arrive after unmount', async () => {
    let resolve: (masks: Record<string, string>) => void = () => undefined;
    load.mockReturnValue(new Promise((done) => (resolve = done)));
    const { result, unmount } = renderHook(() => useReferenceIconMasks());
    unmount();
    await act(async () => {
      resolve({ string: 'data:string' });
      await Promise.resolve();
    });
    expect(result.current).toEqual({});
  });
});

describe('getReferenceChipEditorCss', () => {
  const buildCss = (masks: Record<string, string> = {}) => {
    const { result } = renderHook(() => useEuiTheme());
    return getReferenceChipEditorCss(result.current.euiTheme, masks, 'LIGHT');
  };

  it('styles both tones of the chip', () => {
    const css = buildCss();
    expect(css['.workflowRefChip--neutral']).toEqual({
      backgroundColor: expect.any(String),
      color: expect.any(String),
    });
    expect(css['.workflowRefChip--warning']).toEqual({
      backgroundColor: expect.any(String),
      color: expect.any(String),
    });
  });

  it('paints each type glyph from its mask', () => {
    const css = buildCss({ string: 'data:string', array: 'data:array' });
    expect(css['.workflowRefChipIcon--string::after']).toEqual({
      maskImage: 'url("data:string")',
      WebkitMaskImage: 'url("data:string")',
    });
    expect(css['.workflowRefChipIcon--array::after']).toBeDefined();
    expect(css['.workflowRefChipIcon--number::after']).toBeUndefined();
  });

  it('layers the selection colour over a selected part, keeping its own background', () => {
    const css = buildCss();
    const layer = { backgroundImage: 'linear-gradient(#0b64dd1a, #0b64dd1a)' };
    expect(css['.workflowRefChip--selected']).toEqual(layer);
    // The icon tile sits on top of the slot, so it takes the layer too.
    expect(css['.workflowRefChipIcon--selected, .workflowRefChipIcon--selected::before']).toEqual(
      layer
    );
    // A layer on top of the colour, never instead of it.
    expect(css['.workflowRefChip--selected']).not.toHaveProperty('backgroundColor');
    expect(css['.workflowRefChip--selected']).not.toHaveProperty('background');
  });

  it('never changes the width of a character: edges are shadows, not padding or borders', () => {
    const css = buildCss();
    const widthAffecting = /^(padding|margin|width|border(Width|Inline|Block)?$)/;
    const offenders = Object.entries(css)
      .filter(([selector]) => selector.startsWith('.workflowRefChip--'))
      .flatMap(([selector, rules]) =>
        Object.keys(rules as object)
          .filter((property) => widthAffecting.test(property))
          .map((property) => `${selector} ${property}`)
      );
    expect(offenders).toEqual([]);
  });
});

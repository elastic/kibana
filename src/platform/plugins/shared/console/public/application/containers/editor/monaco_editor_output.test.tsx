/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import type { monaco } from '@kbn/monaco';
import { MonacoEditorOutput } from './monaco_editor_output';
import {
  useEditorReadContext,
  useOutputFilterReadContext,
  useRequestReadContext,
  useServicesContext,
} from '../../contexts';
import { copyTextToClipboard } from '../../lib/copy_text_to_clipboard';
import { useResizeCheckerUtils } from './hooks';

let mockEditorValue = '';
let mockSelectionStartLineNumber = 1;
let mockSelectionEndLineNumber = 1;

const getMockLines = () => mockEditorValue.split('\n');

const getMockPositionAt = (offset: number) => {
  const lines = getMockLines();
  let remainingOffset = offset;

  for (let index = 0; index < lines.length; index++) {
    const lineLengthWithNewLine = lines[index].length + 1;
    if (remainingOffset < lineLengthWithNewLine || index === lines.length - 1) {
      return { lineNumber: index + 1, column: remainingOffset + 1 };
    }
    remainingOffset -= lineLengthWithNewLine;
  }

  return { lineNumber: 1, column: 1 };
};

const createMockModel = (): monaco.editor.ITextModel =>
  ({
    getLineContent: (lineNumber: number) => getMockLines()[lineNumber - 1] ?? '',
    getLineCount: () => getMockLines().length,
    getLineMaxColumn: (lineNumber: number) => (getMockLines()[lineNumber - 1] ?? '').length + 1,
    getPositionAt: getMockPositionAt,
    getValue: () => mockEditorValue,
    getValueInRange: ({ startLineNumber, endLineNumber }: monaco.IRange) =>
      getMockLines()
        .slice(startLineNumber - 1, endLineNumber)
        .join('\n'),
  }) as unknown as monaco.editor.ITextModel;

const mockEditor = {
  createDecorationsCollection: jest.fn(() => ({
    clear: jest.fn(),
    set: jest.fn(),
  })),
  getModel: jest.fn(createMockModel),
  getScrollTop: jest.fn(() => 0),
  getSelection: jest.fn(() => ({
    startLineNumber: mockSelectionStartLineNumber,
    endLineNumber: mockSelectionEndLineNumber,
  })),
  getTopForLineNumber: jest.fn(() => 0),
  hasTextFocus: jest.fn(() => true),
  getDomNode: jest.fn(() => ({
    ownerDocument: { activeElement: { blur: jest.fn() } },
  })),
  onDidBlurEditorText: jest.fn(),
  onDidChangeCursorPosition: jest.fn(),
  onDidChangeCursorSelection: jest.fn(),
  onDidContentSizeChange: jest.fn(),
  onDidScrollChange: jest.fn(),
  setSelection: jest.fn(),
} as unknown as jest.Mocked<monaco.editor.IStandaloneCodeEditor>;

jest.mock('@kbn/code-editor', () => {
  const ReactActual = jest.requireActual('react');

  return {
    CodeEditor: (props: {
      dataTestSubj: string;
      editorDidMount: (editor: monaco.editor.IStandaloneCodeEditor) => void;
      value: string;
    }) => {
      mockEditorValue = props.value;
      ReactActual.useEffect(() => {
        props.editorDidMount(mockEditor);
      }, [props]);

      return <div data-test-subj={props.dataTestSubj}>{props.value}</div>;
    },
  };
});

jest.mock('../../contexts', () => ({
  useEditorReadContext: jest.fn(),
  useOutputFilterReadContext: jest.fn(),
  useRequestReadContext: jest.fn(),
  useServicesContext: jest.fn(),
}));

let mockVectorTileJson = '';
jest.mock('@mapbox/vector-tile', () => ({ VectorTile: jest.fn() }));
jest.mock('pbf', () => jest.fn());
jest.mock('./utils/mapbox_vector_tile', () => ({
  convertMapboxVectorTileToJson: jest.fn(() => mockVectorTileJson),
}));

jest.mock('./hooks', () => ({
  useResizeCheckerUtils: jest.fn(),
}));

jest.mock('../../lib/copy_text_to_clipboard', () => ({
  copyTextToClipboard: jest.fn(),
}));

const mockUseEditorReadContext = useEditorReadContext as jest.MockedFunction<
  typeof useEditorReadContext
>;
const mockUseOutputFilterReadContext = useOutputFilterReadContext as jest.MockedFunction<
  typeof useOutputFilterReadContext
>;
const mockUseRequestReadContext = useRequestReadContext as jest.MockedFunction<
  typeof useRequestReadContext
>;
const mockUseServicesContext = useServicesContext as jest.MockedFunction<typeof useServicesContext>;
const mockUseResizeCheckerUtils = useResizeCheckerUtils as jest.MockedFunction<
  typeof useResizeCheckerUtils
>;
const mockCopyTextToClipboard = copyTextToClipboard as jest.MockedFunction<
  typeof copyTextToClipboard
>;

describe('WHEN rendering Console output', () => {
  const addSuccess = jest.fn();
  const addDanger = jest.fn();
  const responseValue = '{\n  "acknowledged": true\n}';

  beforeEach(() => {
    jest.clearAllMocks();
    mockEditorValue = '';
    mockSelectionStartLineNumber = 1;
    mockSelectionEndLineNumber = 1;
    mockEditor.getModel.mockImplementation(createMockModel);
    mockCopyTextToClipboard.mockResolvedValue(true);
    mockUseEditorReadContext.mockReturnValue({
      settings: {
        fontSize: 14,
        tripleQuotes: false,
        wrapMode: false,
      },
    } as any);
    mockUseOutputFilterReadContext.mockReturnValue({
      expression: '',
      invertMatch: false,
      isExpanded: false,
      mode: 'jq',
    });
    mockUseRequestReadContext.mockReturnValue({
      lastResult: {
        data: [
          {
            request: { data: '', method: 'GET', path: '/' },
            response: {
              contentType: 'application/json',
              statusCode: 200,
              statusText: 'OK',
              timeMs: 1,
              value: responseValue,
            },
          },
        ],
      },
    } as any);
    mockUseServicesContext.mockReturnValue({
      services: {
        notifications: {
          toasts: {
            addDanger,
            addSuccess,
          },
        },
      },
    } as any);
    mockUseResizeCheckerUtils.mockReturnValue({
      destroyResizeChecker: jest.fn(),
      setupResizeChecker: jest.fn(),
    });
  });

  it('SHOULD copy the selected output text to the clipboard', async () => {
    render(
      <I18nProvider>
        <MonacoEditorOutput />
      </I18nProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId('consoleMonacoOutput')).toHaveTextContent('"acknowledged": true')
    );

    await userEvent.click(screen.getByTestId('copyOutputButton'));

    await waitFor(() => expect(mockCopyTextToClipboard).toHaveBeenCalledWith(`${responseValue}\n`));
    expect(addSuccess).toHaveBeenCalled();
    expect(addDanger).not.toHaveBeenCalled();
  });

  const jsonResult = (value: string, contentType = 'application/json') => ({
    request: { data: '', method: 'GET', path: '/' },
    response: { contentType, statusCode: 200, statusText: 'OK', timeMs: 1, value },
  });

  const renderWithTripleQuotes = async (data: unknown[]) => {
    mockUseEditorReadContext.mockReturnValue({
      settings: { fontSize: 14, tripleQuotes: true, wrapMode: false },
    } as any);
    mockUseRequestReadContext.mockReturnValue({ lastResult: { data } } as any);

    render(
      <I18nProvider>
        <MonacoEditorOutput />
      </I18nProvider>
    );

    await waitFor(() => expect(mockEditorValue).toContain('"""'));
  };

  it('SHOULD copy valid JSON, not triple-quoted text, when triple quotes are shown', async () => {
    const rawJson = '{"script":"say \\"hi\\"\\nthere"}';
    await renderWithTripleQuotes([jsonResult(rawJson)]);
    mockSelectionEndLineNumber = mockEditorValue.split('\n').length;

    await userEvent.click(screen.getByTestId('copyOutputButton'));

    await waitFor(() => expect(mockCopyTextToClipboard).toHaveBeenCalled());
    expect(mockCopyTextToClipboard).toHaveBeenCalledWith(`${rawJson}\n`);
  });

  it('SHOULD copy the original JSON when a string value itself contains triple quotes', async () => {
    const rawJson = '{"script":"a\\"\\"\\", \\"extra\\": \\"\\"\\"b\\nc"}';
    await renderWithTripleQuotes([jsonResult(rawJson)]);
    mockSelectionEndLineNumber = mockEditorValue.split('\n').length;

    await userEvent.click(screen.getByTestId('copyOutputButton'));

    await waitFor(() => expect(mockCopyTextToClipboard).toHaveBeenCalled());
    const copied = mockCopyTextToClipboard.mock.calls[0][0];
    expect(copied).toEqual(`${rawJson}\n`);
    expect(JSON.parse(copied)).toEqual({ script: 'a""", "extra": """b\nc' });
  });

  it('SHOULD copy valid JSON for a selected JSON response next to a text response', async () => {
    const jsonBody = '{\n  "script": "say \\"hi\\"\\nthere"\n}';
    const jsonValue = `# 2 GET /_search [200 OK]\n${jsonBody}`;
    await renderWithTripleQuotes([
      jsonResult('# 1 GET /_cat [200 OK]\n{\n  "text": """some text"""\n}', 'text/plain'),
      jsonResult(jsonValue),
    ]);
    // select only the second response
    mockSelectionStartLineNumber = 6;
    mockSelectionEndLineNumber = mockEditorValue.split('\n').length;

    await userEvent.click(screen.getByTestId('copyOutputButton'));

    await waitFor(() => expect(mockCopyTextToClipboard).toHaveBeenCalled());
    expect(mockCopyTextToClipboard).toHaveBeenCalledWith(`${jsonBody}\n`);
  });

  it('SHOULD copy the body without any of the warning lines and the batch header', async () => {
    const body = '{\n  "script": "say \\"hi\\"\\nthere"\n}';
    await renderWithTripleQuotes([
      jsonResult(`# 1 GET /a [200 OK]\n#! first warning\n#! second warning\n${body}`),
      jsonResult(`# 2 GET /b [200 OK]\n#! only warning\n${body}`),
    ]);
    mockSelectionEndLineNumber = mockEditorValue.split('\n').length;

    await userEvent.click(screen.getByTestId('copyOutputButton'));

    await waitFor(() => expect(mockCopyTextToClipboard).toHaveBeenCalled());
    expect(mockCopyTextToClipboard).toHaveBeenCalledWith(`${body}\n${body}\n`);
  });

  it('SHOULD copy valid JSON for a vector tile, which is expanded even without triple quotes', async () => {
    mockVectorTileJson = '{\n  "name": "say \\"hi\\"\\nthere"\n}';
    mockUseRequestReadContext.mockReturnValue({
      lastResult: {
        data: [jsonResult(new ArrayBuffer(0) as any, 'application/vnd.mapbox-vector-tile')],
      },
    } as any);

    render(
      <I18nProvider>
        <MonacoEditorOutput />
      </I18nProvider>
    );
    await waitFor(() => expect(mockEditorValue).toContain('"""'));
    mockSelectionEndLineNumber = mockEditorValue.split('\n').length;

    await userEvent.click(screen.getByTestId('copyOutputButton'));

    await waitFor(() => expect(mockCopyTextToClipboard).toHaveBeenCalled());
    expect(mockCopyTextToClipboard).toHaveBeenCalledWith(`${mockVectorTileJson}\n`);
  });

  it('SHOULD copy valid JSON when a regex filter removes an unrelated field', async () => {
    mockUseOutputFilterReadContext.mockReturnValue({
      expression: 'script|^[{}]',
      invertMatch: false,
      isExpanded: false,
      mode: 'regex',
    });
    await renderWithTripleQuotes([
      jsonResult('{\n  "other": 1,\n  "script": "say \\"hi\\"\\nthere"\n}'),
    ]);
    expect(mockEditorValue).not.toContain('other');
    mockSelectionEndLineNumber = mockEditorValue.split('\n').length;

    await userEvent.click(screen.getByTestId('copyOutputButton'));

    await waitFor(() => expect(mockCopyTextToClipboard).toHaveBeenCalled());
    expect(mockCopyTextToClipboard).toHaveBeenCalledWith(
      '{\n  "script": "say \\"hi\\"\\nthere"\n}\n'
    );
  });

  it('SHOULD copy the unfiltered JSON when the filter cannot be applied to the displayed text', async () => {
    mockUseOutputFilterReadContext.mockReturnValue({
      expression: '.keep',
      invertMatch: false,
      isExpanded: false,
      mode: 'jq',
    });
    const original = '{\n  "script": "a\\nb",\n  "keep": {\n    "x": 1\n  }\n}';
    await renderWithTripleQuotes([jsonResult(original)]);
    // The triple quotes make the displayed text invalid JSON, so the filter is not applied to it
    expect(mockEditorValue).toContain('"""');
    expect(mockEditorValue).toContain('script');
    mockSelectionEndLineNumber = mockEditorValue.split('\n').length;

    await userEvent.click(screen.getByTestId('copyOutputButton'));

    await waitFor(() => expect(mockCopyTextToClipboard).toHaveBeenCalled());
    expect(mockCopyTextToClipboard).toHaveBeenCalledWith(`${original}\n`);
  });

  it('SHOULD copy the right original when responses are displayed identically', async () => {
    // The second body already contains the triple quotes the first one is displayed with
    const first = '{"a":"x\\ny"}';
    const second = '{"a":"""x\ny"""}';
    await renderWithTripleQuotes([
      jsonResult(`# 1 GET /a [200 OK]\n${first}`),
      jsonResult(`# 2 GET /b [200 OK]\n${second}`),
    ]);
    const lines = mockEditorValue.split('\n');
    expect(lines.slice(1, 3).join('\n')).toBe(lines.slice(4).join('\n'));
    // select only the second response
    mockSelectionStartLineNumber = 5;
    mockSelectionEndLineNumber = lines.length;

    await userEvent.click(screen.getByTestId('copyOutputButton'));

    await waitFor(() => expect(mockCopyTextToClipboard).toHaveBeenCalled());
    expect(mockCopyTextToClipboard).toHaveBeenCalledWith(`${second}\n`);
  });

  it('SHOULD show an error when copying the selected output text fails', async () => {
    mockCopyTextToClipboard.mockResolvedValue(false);

    render(
      <I18nProvider>
        <MonacoEditorOutput />
      </I18nProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId('consoleMonacoOutput')).toHaveTextContent('"acknowledged": true')
    );

    await userEvent.click(screen.getByTestId('copyOutputButton'));

    await waitFor(() => expect(mockCopyTextToClipboard).toHaveBeenCalledWith(`${responseValue}\n`));
    expect(addSuccess).not.toHaveBeenCalled();
    expect(addDanger).toHaveBeenCalled();
  });

  it('SHOULD show an error when reading the selected output fails', async () => {
    mockEditor.getModel.mockReturnValue({
      getValue: () => {
        throw new Error('Output parsing failed');
      },
    } as unknown as monaco.editor.ITextModel);

    render(
      <I18nProvider>
        <MonacoEditorOutput />
      </I18nProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId('consoleMonacoOutput')).toHaveTextContent('"acknowledged": true')
    );

    await userEvent.click(screen.getByTestId('copyOutputButton'));

    await waitFor(() => expect(addDanger).toHaveBeenCalled());
    expect(mockCopyTextToClipboard).not.toHaveBeenCalled();
    expect(addSuccess).not.toHaveBeenCalled();
  });

  it('SHOULD show an error when the selected output is empty', async () => {
    mockCopyTextToClipboard.mockResolvedValue(false);
    mockEditor.getModel.mockReturnValue({
      getLineContent: () => '',
      getLineCount: () => 1,
      getLineMaxColumn: () => 1,
      getPositionAt: getMockPositionAt,
      getValue: () => '',
      getValueInRange: () => '',
    } as unknown as monaco.editor.ITextModel);

    render(
      <I18nProvider>
        <MonacoEditorOutput />
      </I18nProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId('consoleMonacoOutput')).toHaveTextContent('"acknowledged": true')
    );

    await userEvent.click(screen.getByTestId('copyOutputButton'));

    await waitFor(() => expect(addDanger).toHaveBeenCalled());
    expect(mockCopyTextToClipboard).toHaveBeenCalledWith('');
    expect(addSuccess).not.toHaveBeenCalled();
  });

  it('SHOULD keep the editor focused when the copy button is pressed', async () => {
    // Pressing the copy button must not blur the output editor: the editor's blur
    // handler hides the actions after 100ms, which is faster than a typical human
    // click is released, so the click would land on a hidden element and never fire.
    render(
      <I18nProvider>
        <MonacoEditorOutput />
      </I18nProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId('consoleMonacoOutput')).toHaveTextContent('"acknowledged": true')
    );

    const mouseDownEvent = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    screen.getByTestId('copyOutputButton').dispatchEvent(mouseDownEvent);

    expect(mouseDownEvent.defaultPrevented).toBe(true);
  });

  it('SHOULD hide the actions and highlight after the copy completes', async () => {
    render(
      <I18nProvider>
        <MonacoEditorOutput />
      </I18nProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId('consoleMonacoOutput')).toHaveTextContent('"acknowledged": true')
    );

    const button = screen.getByTestId('copyOutputButton');
    await userEvent.click(button);

    await waitFor(() => expect(addSuccess).toHaveBeenCalled());
    // The floating actions container is hidden again as the completion feedback.
    const actionsContainer = button.closest('[style]') as HTMLElement;
    await waitFor(() => expect(actionsContainer.style.visibility).toBe('hidden'));
  });

  it('SHOULD hide the actions and highlight after the copy fails', async () => {
    mockCopyTextToClipboard.mockResolvedValue(false);

    render(
      <I18nProvider>
        <MonacoEditorOutput />
      </I18nProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId('consoleMonacoOutput')).toHaveTextContent('"acknowledged": true')
    );

    const button = screen.getByTestId('copyOutputButton');
    await userEvent.click(button);

    await waitFor(() => expect(addDanger).toHaveBeenCalled());
    const actionsContainer = button.closest('[style]') as HTMLElement;
    await waitFor(() => expect(actionsContainer.style.visibility).toBe('hidden'));
  });
});

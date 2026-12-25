/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAX_REASON_TEMPLATE_LENGTH } from '@kbn/alerting-v2-schemas';
import { monaco } from '@kbn/code-editor';
import { ReasonField, validateReasonTemplate } from './reason_field';
import { createFormWrapper } from '../../test_utils';
import { formatReasonTemplateError, parseReasonTemplate } from './parse_reason_template';
import { useQueryColumns } from '../hooks/use_query_columns';

jest.mock('../hooks/use_query_columns');
const mockUseQueryColumns = jest.mocked(useQueryColumns);

const mockContentListener = { dispose: jest.fn() };
const mockDecorations = { set: jest.fn(), clear: jest.fn() };
const mockEditor = {
  getModel: jest.fn(),
  onDidDispose: jest.fn(),
  onDidChangeModelContent: jest.fn(() => mockContentListener),
  createDecorationsCollection: jest.fn(() => mockDecorations),
};

// A single-line model, enough to convert the offsets of a template into editor positions.
const createModel = (initialValue: string) => {
  const model = {
    value: initialValue,
    getValue: () => model.value,
    getPositionAt: (offset: number) => ({ lineNumber: 1, column: offset + 1 }),
    getLineContent: () => model.value,
  };
  return model;
};

jest.mock('@kbn/code-editor', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useEffect } = jest.requireActual('react');
  return {
    ...jest.requireActual('@kbn/code-editor'),
    CodeEditor: ({
      value,
      onChange,
      dataTestSubj,
      placeholder,
      editorDidMount,
    }: {
      value: string;
      onChange: (next: string) => void;
      dataTestSubj: string;
      placeholder?: string;
      editorDidMount: (editor: unknown) => void;
    }) => {
      useEffect(() => editorDidMount(mockEditor), [editorDidMount]);
      return (
        <textarea
          data-test-subj={dataTestSubj}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    },
  };
});

describe('ReasonField', () => {
  let registerProvider: jest.SpyInstance;
  let setModelMarkers: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseQueryColumns.mockReturnValue({ data: [] } as unknown as ReturnType<
      typeof useQueryColumns
    >);
    mockEditor.getModel.mockReturnValue(createModel(''));
    setModelMarkers = jest.spyOn(monaco.editor, 'setModelMarkers').mockImplementation();
    registerProvider = jest
      .spyOn(monaco.languages, 'registerCompletionItemProvider')
      .mockReturnValue({ dispose: jest.fn() });
  });

  afterEach(() => {
    registerProvider.mockRestore();
    setModelMarkers.mockRestore();
    jest.useRealTimers();
  });

  it('renders an optional reason editor', () => {
    render(<ReasonField />, { wrapper: createFormWrapper() });

    expect(screen.getByTestId('ruleReasonInput')).toHaveValue('');
    expect(screen.getByText('Reason')).toBeInTheDocument();
    expect(screen.getByText('optional')).toBeInTheDocument();
  });

  it('shows an example of the syntax as placeholder', () => {
    render(<ReasonField />, { wrapper: createFormWrapper() });

    expect(
      screen.getByPlaceholderText('Example: CPU on {{ data.host.name }} was {{ data.cpu_pct }}%')
    ).toBeInTheDocument();
  });

  it('shows the template of the rule', () => {
    render(<ReasonField />, {
      wrapper: createFormWrapper({ reason: { template: 'CPU on {{ data.host.name }}' } }),
    });

    expect(screen.getByTestId('ruleReasonInput')).toHaveValue('CPU on {{ data.host.name }}');
  });

  it('updates the value when the user types a template', async () => {
    const user = userEvent.setup();
    render(<ReasonField />, { wrapper: createFormWrapper() });

    await user.click(screen.getByTestId('ruleReasonInput'));
    await user.paste('Delay {{ data.delay }}');

    expect(screen.getByTestId('ruleReasonInput')).toHaveValue('Delay {{ data.delay }}');
  });

  it('registers the completion provider for the liquid language on mount', () => {
    render(<ReasonField />, { wrapper: createFormWrapper() });

    expect(registerProvider).toHaveBeenCalledTimes(1);
    expect(registerProvider).toHaveBeenCalledWith(
      'liquid',
      expect.objectContaining({ provideCompletionItems: expect.any(Function) })
    );
  });

  it('offers the rule variables as suggestions inside an open expression', () => {
    const model = createModel('{{ ');
    mockEditor.getModel.mockReturnValue(model);
    render(<ReasonField />, { wrapper: createFormWrapper() });

    const [, provider] = registerProvider.mock.calls[0];
    const { suggestions } = provider.provideCompletionItems(model, { lineNumber: 1, column: 4 });

    expect(suggestions.map(({ label }: { label: string }) => label)).toEqual(
      expect.arrayContaining([
        'rule.id',
        'rule.name',
        'rule.description',
        'rule.tags',
        'rule.version',
      ])
    );
  });

  it('removes the completion provider when the editor is disposed', () => {
    render(<ReasonField />, { wrapper: createFormWrapper() });

    const { dispose } = registerProvider.mock.results[0].value;
    const [onDispose] = mockEditor.onDidDispose.mock.calls[0];
    onDispose();

    expect(dispose).toHaveBeenCalledTimes(1);
    expect(mockDecorations.clear).toHaveBeenCalled();
  });

  describe('markers', () => {
    const OWNER = 'alertingV2ReasonTemplate';
    const mockColumns = (names: string[]) =>
      mockUseQueryColumns.mockReturnValue({
        data: names.map((name) => ({ name, type: 'keyword' })),
      } as unknown as ReturnType<typeof useQueryColumns>);

    const renderWithTemplate = (template: string) => {
      const model = createModel(template);
      mockEditor.getModel.mockReturnValue(model);
      const view = render(<ReasonField />, {
        wrapper: createFormWrapper({ reason: { template } }),
      });
      return { model, ...view };
    };

    it('attaches the markers to the editor and detaches them when it is disposed', () => {
      renderWithTemplate('CPU on {{ data.host.name }}');

      expect(mockEditor.createDecorationsCollection).toHaveBeenCalledTimes(1);
      expect(mockEditor.onDidChangeModelContent).toHaveBeenCalledTimes(1);

      const [onDispose] = mockEditor.onDidDispose.mock.calls[0];
      onDispose();

      expect(mockContentListener.dispose).toHaveBeenCalledTimes(1);
    });

    it('does not make the field invalid', () => {
      mockColumns(['host.name']);
      renderWithTemplate('{{ data.p95 }}');

      expect(screen.getByTestId('ruleReasonInput')).not.toHaveAttribute('aria-invalid', 'true');
    });

    it('refreshes the markers when the columns of the query change', () => {
      mockColumns([]);
      const { model, rerender } = renderWithTemplate('{{ data.p95 }}');
      expect(setModelMarkers).toHaveBeenLastCalledWith(model, OWNER, []);

      mockColumns(['host.name']);
      rerender(<ReasonField />);

      expect(setModelMarkers).toHaveBeenLastCalledWith(model, OWNER, [
        expect.objectContaining({
          severity: monaco.MarkerSeverity.Warning,
          message: expect.stringContaining('data.p95'),
        }),
      ]);
    });

    it('reads the columns without dropping the ones with no values', () => {
      render(<ReasonField />, { wrapper: createFormWrapper() });

      expect(mockUseQueryColumns).toHaveBeenCalledWith(
        expect.objectContaining({ dropNullColumns: false })
      );
    });
  });
});

describe('validateReasonTemplate', () => {
  it('accepts an unset or empty reason', () => {
    expect(validateReasonTemplate(undefined)).toBe(true);
    expect(validateReasonTemplate('')).toBe(true);
  });

  it('rejects a blank reason', () => {
    expect(validateReasonTemplate('   ')).toBe('Reason cannot be blank.');
  });

  it('accepts a reason of the maximum length and rejects a longer one', () => {
    expect(validateReasonTemplate('a'.repeat(MAX_REASON_TEMPLATE_LENGTH))).toBe(true);
    expect(validateReasonTemplate('a'.repeat(MAX_REASON_TEMPLATE_LENGTH + 1))).toBe(
      `Reason cannot exceed ${MAX_REASON_TEMPLATE_LENGTH} characters.`
    );
  });

  it('accepts a template that parses, even with an unknown variable', () => {
    expect(validateReasonTemplate('CPU on {{ data.host.name }} was {{ data.typo }}%')).toBe(true);
  });

  it.each([
    ['an unclosed output', '{{ data.x'],
    ['an unknown filter', '{{ data.x | upcasee }}'],
  ])('rejects a template with %s, reporting the engine message', (_, template) => {
    const parsed = parseReasonTemplate(template);
    if (parsed.valid) {
      throw new Error('the template should not parse');
    }

    expect(validateReasonTemplate(template)).toBe(formatReasonTemplateError(parsed.message));
  });
});

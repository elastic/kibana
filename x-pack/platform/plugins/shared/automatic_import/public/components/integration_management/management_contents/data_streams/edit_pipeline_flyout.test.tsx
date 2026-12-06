/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect } from 'react';
import {
  act,
  render as rtlRender,
  screen,
  within,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import userEvent from '@testing-library/user-event';
import { EditPipelineFlyout } from './edit_pipeline_flyout';
import type {
  DataStreamEditState,
  DataStreamResponse,
  DataStreamResults,
} from '../../../../../common';

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: I18nProvider });

const stageType = async (fieldName: string, type: string) => {
  await userEvent.click(screen.getByTestId(`mappingEditorEditType-${fieldName}`));
  await userEvent.click(screen.getByTestId(`mappingEditorInlineTypeSelect-${fieldName}`));
  await userEvent.click(screen.getByTestId(`mappingEditorTypeOption-${type}`));
};

const mockSetModelMarkers = jest.fn();
const mockRevealLine = jest.fn();
const mockEditorValue = { current: '' };
const mockEditorText = { current: '' };
const mockEditor = {
  getModel: () => ({
    getLineCount: () => mockEditorText.current.split('\n').length,
    getLineFirstNonWhitespaceColumn: () => 1,
    getLineMaxColumn: () => 80,
    isDisposed: () => false,
  }),
  revealLineInCenter: mockRevealLine,
  setPosition: jest.fn(),
  focus: jest.fn(),
};

const MockEditorMount = ({ value, onMount }: { value: string; onMount: () => void }) => {
  mockEditorText.current = value;
  useEffect(() => {
    onMount();
  }, [onMount]);
  return null;
};

jest.mock('@kbn/code-editor', () => ({
  XJSON_LANG_ID: 'xjson',
  monaco: {
    editor: { setModelMarkers: (...args: unknown[]) => mockSetModelMarkers(...args) },
    MarkerSeverity: { Error: 8 },
  },
  CodeEditor: jest.fn(({ value, onChange, editorDidMount }) => (
    <div>
      <MockEditorMount value={value} onMount={() => editorDidMount?.(mockEditor)} />
      <div data-test-subj="code-editor">{value}</div>
      <button
        type="button"
        data-test-subj="code-editor-set"
        onClick={() => onChange?.(mockEditorValue.current)}
      >
        {'Set editor value'}
      </button>
      <button
        type="button"
        data-test-subj="code-editor-invalid"
        onClick={() => onChange?.('{ "processors": [')}
      >
        {'Make editor value invalid'}
      </button>
      <button
        type="button"
        data-test-subj="code-editor-change"
        onClick={() =>
          onChange?.(
            JSON.stringify(
              {
                processors: [
                  {
                    set: {
                      field: 'test.field',
                      value: 'updated',
                    },
                  },
                ],
              },
              null,
              2
            )
          )
        }
      >
        {'Change editor value'}
      </button>
      <button
        type="button"
        className="euiCodeBlock__copyButton"
        data-test-subj="code-editor-copy"
        aria-label="Copy"
      >
        {'Copy'}
      </button>
    </div>
  )),
}));

const mockUseGetDataStreamResults = jest.fn();
const mockApplyEdits = jest.fn();
jest.mock('../../../../common', () => ({
  useGetDataStreamResults: (integrationId: string, dataStreamId: string) =>
    mockUseGetDataStreamResults(integrationId, dataStreamId),
  useApplyDataStreamEdits: () => ({
    applyDataStreamEditsMutation: {
      mutateAsync: mockApplyEdits,
      isLoading: false,
    },
  }),
}));

const mockSelectPipelineTab = jest.fn();
const mockUseAuthorization = jest.fn();
jest.mock('../../../../common/hooks/use_authorization', () => ({
  useAuthorization: () => mockUseAuthorization(),
}));

const mockUIState = {
  selectedPipelineTab: 'table' as 'table' | 'pipeline',
  selectPipelineTab: mockSelectPipelineTab,
};

jest.mock('../../contexts', () => ({
  useUIState: () => mockUIState,
}));

const mockReportCodeEditorCopyClicked = jest.fn();
const mockReportPipelineEdited = jest.fn();
const mockReportEditPipelineTabOpened = jest.fn();
jest.mock('../../../telemetry_context', () => ({
  useTelemetry: () => ({
    sessionId: 'test-session-id',
    reportDataStreamFlyoutOpened: jest.fn(),
    reportEditDataStreamFlyoutOpened: jest.fn(),
    reportAnalyzeLogsTriggered: jest.fn(),
    reportEditPipelineTabOpened: mockReportEditPipelineTabOpened,
    reportCodeEditorCopyClicked: mockReportCodeEditorCopyClicked,
    reportPipelineEdited: mockReportPipelineEdited,
  }),
}));

const createMockDataStream = (overrides: Partial<DataStreamResponse> = {}): DataStreamResponse => ({
  dataStreamId: 'ds-1',
  title: 'Test Data Stream',
  description: 'Test description',
  status: 'completed',
  inputTypes: [{ name: 'filestream' }],
  ...overrides,
});

const createMockResults = (overrides: Partial<DataStreamResults> = {}): DataStreamResults => ({
  ingest_pipeline: {
    processors: [
      {
        set: {
          field: 'test.field',
          value: 'test_value',
        },
      },
    ],
  },
  results: [
    {
      '@timestamp': '2024-01-01T00:00:00Z',
      message: 'Test log message',
      'test.field': 'test_value',
      'test.number': 42,
      'test.boolean': true,
      'test.nested': {
        inner: 'value',
      },
    },
    {
      '@timestamp': '2024-01-02T00:00:00Z',
      message: 'Second log message',
      'test.field': 'another_value',
    },
  ],
  field_mapping: [
    { name: '@timestamp', type: 'date', is_ecs: true },
    { name: 'message', type: 'match_only_text', is_ecs: true },
    { name: 'test.field', type: 'keyword', is_ecs: false },
    { name: 'test.number', type: 'long', is_ecs: false },
    { name: 'test.boolean', type: 'boolean', is_ecs: false },
    { name: 'test.nested.inner', type: 'keyword', is_ecs: false },
  ],
  field_type_overrides: [],
  approved_field_types: [],
  data_stream_approved: false,
  version: 'WzEsMV0=',
  ...overrides,
});

const EXTRA_FIELDS = Array.from({ length: 12 }, (_, index) => `extra.field_${index}`);

/** Adds 12 keyword fields, so the table has a second page. */
const withExtraFields = (): DataStreamResults => {
  const results = createMockResults();
  return {
    ...results,
    results: [
      { ...results.results[0], ...Object.fromEntries(EXTRA_FIELDS.map((name) => [name, 'value'])) },
      results.results[1],
    ],
    field_mapping: [
      ...(results.field_mapping ?? []),
      ...EXTRA_FIELDS.map((name) => ({ name, type: 'keyword', is_ecs: false })),
    ],
  };
};

const mockResults = (
  data: DataStreamResults | undefined,
  state: { isLoading?: boolean; isError?: boolean; error?: Error | null } = {}
) =>
  mockUseGetDataStreamResults.mockReturnValue({
    data,
    isLoading: false,
    isError: false,
    error: null,
    refetch: jest.fn(),
    ...state,
  });

const failure = (...fieldErrors: Array<Record<string, unknown>>) => ({
  status: 'failure',
  field_errors: fieldErrors,
});

const valueError = (name: string, issue: string, failing = 1, total = 1) => ({
  name,
  issue,
  failing_documents: failing,
  total_documents: total,
});

const LOCKED_TEXT_ERROR = { name: 'test.text', issue: 'approved_field_locked' };

const generatedConvert = (field: string, type: string) => ({
  convert: { tag: `automatic_import_field_type:${field}`, field, type },
});

const setEditorText = (pipeline: string | object) => {
  mockEditorValue.current = typeof pipeline === 'string' ? pipeline : JSON.stringify(pipeline);
  fireEvent.click(screen.getByTestId('code-editor-set'));
};

/** Answers the next preview with the pipeline it was sent. */
const echoPreview = (overrides: Partial<DataStreamResults> = {}) =>
  mockApplyEdits.mockImplementationOnce(async ({ ingestPipeline }: { ingestPipeline: string }) => ({
    status: 'preview',
    dropped_field_types: [],
    ...createMockResults({ ingest_pipeline: JSON.parse(ingestPipeline), ...overrides }),
  }));

const lastRequest = () => mockApplyEdits.mock.calls[mockApplyEdits.mock.calls.length - 1][0];

describe('EditPipelineFlyout', () => {
  const defaultProps = {
    integrationId: 'integration-123',
    dataStream: createMockDataStream(),
    onClose: jest.fn(),
    editState: 'editable' as DataStreamEditState,
  };

  type Tab = 'table' | 'pipeline';

  /** Renders the flyout on a tab. `showTab` clicks a tab and renders it the way the UI state would. */
  const renderFlyout = ({
    tab = 'table',
    ...props
  }: { tab?: Tab } & Partial<typeof defaultProps> = {}) => {
    mockUIState.selectedPipelineTab = tab;
    const flyout = () => <EditPipelineFlyout {...defaultProps} {...props} />;
    const view = render(flyout());
    const rerender = () => view.rerender(flyout());
    const showTab = async (next: Tab) => {
      await userEvent.click(
        screen.getByRole('tab', { name: next === 'table' ? 'Table' : 'Ingest pipeline' })
      );
      await waitFor(() => expect(mockSelectPipelineTab).toHaveBeenLastCalledWith(next));
      mockUIState.selectedPipelineTab = next;
      rerender();
    };
    return { rerender, showTab };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAuthorization.mockReturnValue({ canEditIntegration: true });
    mockApplyEdits.mockImplementation(async ({ dryRun }: { dryRun: boolean }) => ({
      status: dryRun ? 'preview' : 'saved',
      dropped_field_types: [],
      ...createMockResults(),
    }));
    mockResults(createMockResults());
  });

  describe('opening the flyout', () => {
    it('shows a spinner while the results load', () => {
      mockResults(undefined, { isLoading: true });
      renderFlyout();

      expect(screen.getByRole('progressbar')).toBeInTheDocument();
    });

    it('shows why the results could not be loaded', () => {
      mockResults(undefined, { isError: true, error: new Error('Test error') });
      renderFlyout();

      expect(screen.getByText('Error loading data')).toBeInTheDocument();
      expect(screen.getByText('Test error')).toBeInTheDocument();
    });

    it('shows both tabs read-only without the edit privilege', async () => {
      mockUseAuthorization.mockReturnValue({ canEditIntegration: false });
      const { rerender } = renderFlyout();

      expect(screen.getByText('Test Data Stream')).toBeInTheDocument();
      expect(screen.queryByTestId('mappingEditorEditType-test.number')).not.toBeInTheDocument();
      expect(screen.getByTestId('editPipelineFlyoutReadOnlyNotice')).toHaveTextContent(
        'view-only access'
      );
      expect(screen.queryByTestId('mappingEditorApplyButton')).not.toBeInTheDocument();

      mockUIState.selectedPipelineTab = 'pipeline';
      rerender();

      expect(screen.queryByTestId('code-editor')).not.toBeInTheDocument();
      expect(screen.getByTestId('editPipelineFlyoutReadOnlyPipeline')).toBeInTheDocument();
      expect(screen.getByTestId('editPipelineFlyoutReadOnlyNotice')).toHaveTextContent(
        'view-only access'
      );
      expect(screen.queryByTestId('editPipelineFlyoutSaveButton')).not.toBeInTheDocument();

      // Going back to the Table needs no preview.
      await userEvent.click(screen.getByRole('tab', { name: 'Table' }));
      await waitFor(() => expect(mockSelectPipelineTab).toHaveBeenCalledWith('table'));
      expect(mockApplyEdits).not.toHaveBeenCalled();
    });

    it.each([
      ['loading', 'Checking whether you can edit this data stream'],
      ['error', 'Couldn’t check whether you can edit this data stream'],
      ['reanalyzing', 'Analysis is in progress'],
    ] as const)('explains why nothing can be edited while edit state is %s', (editState, text) => {
      const { rerender } = renderFlyout({ editState });

      expect(screen.getByTestId('editPipelineFlyoutReadOnlyNotice')).toHaveTextContent(text);
      expect(screen.queryByTestId('mappingEditorEditType-test.field')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mappingEditorFooter')).not.toBeInTheDocument();

      mockUIState.selectedPipelineTab = 'pipeline';
      rerender();

      expect(screen.getByTestId('editPipelineFlyoutReadOnlyNotice')).toHaveTextContent(text);
      expect(screen.queryByTestId('code-editor')).not.toBeInTheDocument();
      expect(screen.getByTestId('editPipelineFlyoutReadOnlyPipeline')).toHaveTextContent(
        'test_value'
      );
      expect(screen.queryByTestId('mappingEditorFooter')).not.toBeInTheDocument();
    });

    it('keeps every field type read-only once the data stream is approved', () => {
      mockResults(
        createMockResults({
          approved_field_types: [{ name: 'test.field', type: 'keyword' }],
          data_stream_approved: true,
        })
      );
      renderFlyout();

      expect(screen.queryByTestId('editPipelineFlyoutApprovedNotice')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mappingEditorTypeHeaderTip')).not.toBeInTheDocument();
      expect(screen.queryAllByTestId(/^mappingEditorEditType-/)).toHaveLength(0);
      expect(screen.queryAllByTestId(/^mappingEditorApprovedType-/)).toHaveLength(0);
      expect(screen.getByTestId('mappingEditorFooter')).toBeInTheDocument();
    });
  });

  describe('browsing samples', () => {
    it('lists the fields of the current sample with their types and values', () => {
      renderFlyout();

      expect(screen.getByText('Test Data Stream')).toBeInTheDocument();
      expect(screen.getByText('Documents')).toBeInTheDocument();
      for (const name of ['Field', 'Type', 'Value']) {
        expect(screen.getByRole('columnheader', { name })).toBeInTheDocument();
      }
      const typeHeader = screen.getByRole('columnheader', { name: 'Type' });
      expect(within(typeHeader).getByRole('button')).toBeInTheDocument();
      expect(within(typeHeader).getByTestId('mappingEditorTypeHeaderTip')).toBeInTheDocument();

      for (const text of [
        '@timestamp',
        'message',
        'test.field',
        'test.number',
        'test.nested.inner',
      ]) {
        expect(screen.getByText(text)).toBeInTheDocument();
      }
      for (const text of ['Test log message', 'test_value', '42', 'true', 'value']) {
        expect(screen.getByText(text)).toBeInTheDocument();
      }
      expect(
        screen.getByRole('table').querySelectorAll('[data-euiicon-type^="token"]').length
      ).toBeGreaterThan(0);

      // ECS fields keep their type; custom fields can be edited.
      expect(screen.queryByTestId('mappingEditorEditType-@timestamp')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mappingEditorEditType-message')).not.toBeInTheDocument();
      expect(screen.getByTestId('mappingEditorEditType-test.boolean')).toBeEnabled();

      const footer = screen.getByTestId('mappingEditorFooter');
      expect(within(footer).getByRole('button', { name: 'Reset' })).toBeInTheDocument();
      expect(within(footer).getByRole('button', { name: 'Save' })).toBeInTheDocument();
    });

    it('lists fields from wrapped _source samples when there are no field mappings', () => {
      mockResults({
        ...createMockResults(),
        results: [{ _source: { message: 'Wrapped log message', 'test.field': 'wrapped_value' } }],
        field_mapping: [],
      });
      renderFlyout();

      expect(screen.getByText('message')).toBeInTheDocument();
      expect(screen.getByText('test.field')).toBeInTheDocument();
      expect(screen.getByText('Wrapped log message')).toBeInTheDocument();
      expect(screen.getByText('wrapped_value')).toBeInTheDocument();
    });

    it('expands arrays of objects into their fields, without brackets for a single value', () => {
      mockResults({
        ...createMockResults(),
        results: [
          {
            rules: [
              { name: 'block-ssh', owner: 'admin' },
              { name: 'allow-web', owner: 'admin' },
            ],
            hosts: [{ name: 'web-1' }],
            tags: ['prod'],
          },
        ],
        field_mapping: [
          { name: 'rules.name', type: 'keyword', is_ecs: false },
          { name: 'rules.owner', type: 'keyword', is_ecs: false },
          { name: 'hosts.name', type: 'keyword', is_ecs: false },
          { name: 'tags', type: 'keyword', is_ecs: false },
        ],
      });
      renderFlyout();

      expect(screen.queryByText('rules')).not.toBeInTheDocument();
      expect(screen.getByText('rules.name')).toBeInTheDocument();
      expect(screen.getByText('["block-ssh","allow-web"]')).toBeInTheDocument();
      expect(screen.getByText('["admin","admin"]')).toBeInTheDocument();
      expect(screen.getByText('web-1')).toBeInTheDocument();
      expect(screen.getByText('prod')).toBeInTheDocument();
    });

    it('pages through fields and stays on the page after staging a type change', async () => {
      mockResults(withExtraFields());
      renderFlyout();

      await userEvent.click(screen.getByTestId('pagination-button-1'));
      const [editButton] = screen.getAllByTestId(/^mappingEditorEditType-/);
      const fieldName = editButton
        .getAttribute('data-test-subj')
        ?.replace('mappingEditorEditType-', '');

      await stageType(fieldName ?? '', 'text');

      expect(screen.getByTestId(`mappingEditorEditType-${fieldName}`)).toBeInTheDocument();
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

      await userEvent.click(screen.getByTestId('tablePaginationPopoverButton'));
      expect(screen.getByTestId('tablePagination-100-rows')).toBeInTheDocument();
    });

    it('moves between samples and keeps staged changes until they are reset', async () => {
      renderFlyout();
      expect(screen.getByText('test_value')).toBeInTheDocument();

      await stageType('test.number', 'short');
      const samples = screen.getByRole('navigation', { name: /edit pipeline pagination/i });
      await userEvent.click(within(samples).getByTestId('pagination-button-next'));

      expect(screen.getByText('Second log message')).toBeInTheDocument();
      expect(screen.getByText('another_value')).toBeInTheDocument();
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
      expect(screen.getByTestId('mappingEditorApplyButton')).toBeEnabled();

      await userEvent.click(screen.getByRole('button', { name: 'Reset' }));

      expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
      expect(screen.getByTestId('mappingEditorApplyButton')).toBeDisabled();
    });
  });

  describe('changing field types', () => {
    it('saves only the changed fields, locks editing while saving, then closes', async () => {
      let finishSave: (value: unknown) => void = () => {};
      mockApplyEdits.mockReturnValueOnce(
        new Promise((resolve) => {
          finishSave = resolve;
        })
      );
      const onClose = jest.fn();
      renderFlyout({ onClose });

      await stageType('test.number', 'short');
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
      await userEvent.click(screen.getByTestId('mappingEditorApplyButton'));

      expect(mockApplyEdits).toHaveBeenCalledWith({
        integrationId: 'integration-123',
        dataStreamId: 'ds-1',
        version: 'WzEsMV0=',
        ingestPipeline: expect.stringContaining('"processors"'),
        changes: [{ name: 'test.number', type: 'short' }],
        dryRun: false,
        acknowledgeBreakingChanges: false,
        sessionId: 'test-session-id',
      });
      expect(screen.getByTestId('mappingEditorEditType-test.field')).toBeDisabled();
      expect(onClose).not.toHaveBeenCalled();

      await act(async () => {
        finishSave({ status: 'saved', dropped_field_types: [], ...createMockResults() });
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('warns without blocking save when sample values are certain to fail', async () => {
      renderFlyout();

      await stageType('test.field', 'constant_keyword');

      expect(screen.getByTestId('mappingEditorInlineTypeSelect-test.field')).toBeInTheDocument();
      expect(
        screen.getByText('Values aren’t the same in every sample. 1 of 2 samples are affected.')
      ).toBeInTheDocument();
      expect(screen.getByTestId('mappingEditorApplyButton')).toBeEnabled();
    });

    it('marks rows that failed the server check and keeps save enabled', async () => {
      mockApplyEdits.mockResolvedValue(failure(valueError('test.number', 'out_of_range')));
      const onClose = jest.fn();
      renderFlyout({ onClose });

      await stageType('test.number', 'short');
      await userEvent.click(screen.getByTestId('mappingEditorApplyButton'));

      expect(
        await screen.findByText('Values are out of range for short. 1 of 1 sample is affected.')
      ).toBeInTheDocument();
      expect(screen.getByTestId('mappingEditorServerErrors')).toHaveTextContent('test.number');
      expect(screen.getByTestId('mappingEditorApplyButton')).toBeEnabled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('clears a search that hides a failing field, then keeps later searches', async () => {
      const failingField = EXTRA_FIELDS[11];
      mockResults(withExtraFields());
      mockApplyEdits.mockResolvedValue(failure(valueError(failingField, 'out_of_range')));
      renderFlyout();
      const searchBox = screen.getByPlaceholderText('Filter by field, type, value');

      await userEvent.type(searchBox, failingField);
      await stageType(failingField, 'short');
      await userEvent.click(screen.getByTestId('mappingEditorApplyButton'));

      expect(await screen.findByTestId('mappingEditorServerErrors')).toHaveTextContent(
        failingField
      );
      expect(searchBox).toHaveValue('');
      expect(
        screen.getByTestId(`mappingEditorInlineTypeSelect-${failingField}`)
      ).toBeInTheDocument();

      // Staging another field doesn't move the table again.
      await userEvent.type(searchBox, 'test.field');
      await stageType('test.field', 'text');
      expect(searchBox).toHaveValue('test.field');
    });

    it('shows the first field that failed the server check when the table is sorted', async () => {
      const [failingField] = EXTRA_FIELDS;
      mockResults(withExtraFields());
      mockApplyEdits.mockResolvedValue(failure(valueError(failingField, 'out_of_range')));
      renderFlyout();

      await stageType(failingField, 'short');
      // Sorting by field name, descending, moves the failing field off the first page.
      const fieldHeader = screen.getByRole('columnheader', { name: /Field/ });
      await userEvent.click(within(fieldHeader).getByRole('button'));
      await userEvent.click(within(fieldHeader).getByRole('button'));
      expect(
        screen.queryByTestId(`mappingEditorInlineTypeSelect-${failingField}`)
      ).not.toBeInTheDocument();
      await userEvent.click(screen.getByTestId('mappingEditorApplyButton'));

      expect(await screen.findByTestId('mappingEditorServerErrors')).toHaveTextContent(
        failingField
      );
      expect(
        screen.getByTestId(`mappingEditorInlineTypeSelect-${failingField}`)
      ).toBeInTheDocument();
    });

    it('shows why an approved field failed without offering a type select', async () => {
      mockResults(
        createMockResults({
          approved_field_types: [{ name: 'test.number', type: 'long' }],
          data_stream_approved: true,
        })
      );
      echoPreview();
      const { showTab } = renderFlyout({ tab: 'pipeline' });

      await userEvent.click(screen.getByTestId('code-editor-change'));
      await showTab('table');
      mockApplyEdits.mockResolvedValue(
        failure({ ...valueError('test.number', 'not_numeric', 1, 2), approved_type: 'long' })
      );
      await userEvent.click(screen.getByTestId('mappingEditorApplyButton'));

      expect(await screen.findByTestId('mappingEditorError-test.number')).toHaveTextContent(
        'Values aren’t numbers. 1 of 2 samples are affected. The approved type is long.'
      );
      expect(
        screen.queryByTestId('mappingEditorInlineTypeSelect-test.number')
      ).not.toBeInTheDocument();
    });
  });

  describe('editing the ingest pipeline', () => {
    it('shows the pipeline as formatted JSON and reports copies', async () => {
      renderFlyout({ tab: 'pipeline' });

      const editor = screen.getByTestId('code-editor');
      expect(editor).toHaveTextContent('processors');
      expect(editor).toHaveTextContent('test.field');
      const footer = screen.getByTestId('mappingEditorFooter');
      expect(within(footer).getByRole('button', { name: 'Reset' })).toBeInTheDocument();
      expect(within(footer).getByTestId('editPipelineFlyoutSaveButton')).toBeInTheDocument();

      await userEvent.click(screen.getByTestId('code-editor-copy'));
      expect(mockReportCodeEditorCopyClicked).toHaveBeenCalledWith(
        expect.objectContaining({ integrationId: 'integration-123', dataStreamId: 'ds-1' })
      );
    });

    it('shows the editor when there are no samples to page through', () => {
      mockResults({ ...createMockResults(), results: [] });
      renderFlyout({ tab: 'pipeline' });

      expect(screen.getByTestId('code-editor')).toBeInTheDocument();
      expect(
        screen.queryByRole('navigation', { name: /edit pipeline pagination/i })
      ).not.toBeInTheDocument();
    });

    it('saves the edited pipeline, reports the edit, and closes', async () => {
      const onClose = jest.fn();
      renderFlyout({ tab: 'pipeline', onClose });

      await userEvent.click(screen.getByTestId('code-editor-change'));
      await userEvent.click(screen.getByTestId('editPipelineFlyoutSaveButton'));

      expect(mockApplyEdits).toHaveBeenCalledWith({
        integrationId: 'integration-123',
        dataStreamId: 'ds-1',
        version: 'WzEsMV0=',
        ingestPipeline: expect.stringContaining('"updated"'),
        changes: [],
        dryRun: false,
        acknowledgeBreakingChanges: false,
        sessionId: 'test-session-id',
      });
      expect(mockReportPipelineEdited).toHaveBeenCalledWith(
        expect.objectContaining({
          integrationId: 'integration-123',
          dataStreamId: 'ds-1',
          linesAdded: expect.any(Number),
          linesRemoved: expect.any(Number),
          netLineChange: expect.any(Number),
        })
      );
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('keeps invalid JSON on the pipeline tab without calling the server', async () => {
      renderFlyout({ tab: 'pipeline' });

      await userEvent.click(screen.getByTestId('code-editor-invalid'));
      await userEvent.click(screen.getByRole('tab', { name: 'Table' }));

      expect(await screen.findByTestId('editPipelineFlyoutApplyError')).toHaveTextContent(
        'Invalid ingest pipeline JSON'
      );
      expect(mockApplyEdits).not.toHaveBeenCalled();
      expect(mockSelectPipelineTab).not.toHaveBeenCalled();
    });

    describe('when typing stops', () => {
      const TAGGED_PIPELINE = JSON.stringify(
        { processors: [{ set: { field: 'x', value: 'y', tag: 'set_x' } }] },
        null,
        2
      );
      const regression = {
        status: 'failure',
        field_errors: [],
        pipeline_errors: {
          failed_samples: 2,
          baseline_failed_samples: 0,
          error_groups: [
            {
              error: 'field [x] not present',
              count: 2,
              example_sample: '{}',
              processor_tag: 'set_x',
            },
          ],
        },
      };
      const stopTyping = async () => {
        await act(async () => {
          jest.advanceTimersByTime(800);
        });
      };

      beforeEach(() => {
        jest.useFakeTimers();
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      it('checks the pipeline, marks the failing processor, and clears once fixed', async () => {
        mockApplyEdits.mockResolvedValueOnce(regression);
        renderFlyout({ tab: 'pipeline' });

        setEditorText(TAGGED_PIPELINE);
        expect(mockApplyEdits).not.toHaveBeenCalled();
        await stopTyping();

        expect(mockApplyEdits).toHaveBeenCalledWith(
          expect.objectContaining({ ingestPipeline: TAGGED_PIPELINE, dryRun: true })
        );
        expect(screen.getByRole('tabpanel')).toContainElement(
          screen.getByTestId('editPipelineFlyoutPipelineErrors')
        );
        expect(screen.getByTestId('code-editor')).toHaveTextContent('set_x');
        expect(mockSelectPipelineTab).not.toHaveBeenCalled();
        expect(mockSetModelMarkers).toHaveBeenLastCalledWith(
          expect.anything(),
          'automaticImportPipeline',
          [
            expect.objectContaining({
              startLineNumber: 7,
              message: 'field [x] not present (2 samples)',
            }),
          ]
        );
        fireEvent.click(screen.getByRole('button', { name: 'Go to line 7' }));
        expect(mockRevealLine).toHaveBeenCalledWith(7);

        fireEvent.click(screen.getByTestId('code-editor-change'));
        await stopTyping();

        expect(screen.queryByTestId('editPipelineFlyoutPipelineErrors')).not.toBeInTheDocument();
        expect(mockSetModelMarkers).toHaveBeenLastCalledWith(
          expect.anything(),
          'automaticImportPipeline',
          []
        );
      });

      it('cancels and ignores a check that newer typing replaces', async () => {
        let finishFirstCheck: (value: unknown) => void = () => {};
        mockApplyEdits.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishFirstCheck = resolve;
            })
        );
        renderFlyout({ tab: 'pipeline' });

        setEditorText(TAGGED_PIPELINE);
        await stopTyping();
        expect(screen.getByTestId('editPipelineFlyoutChecking')).toBeInTheDocument();
        const [[firstCheck]] = mockApplyEdits.mock.calls;
        expect(firstCheck.abortSignal.aborted).toBe(false);

        fireEvent.click(screen.getByTestId('code-editor-change'));
        expect(firstCheck.abortSignal.aborted).toBe(true);
        await act(async () => {
          finishFirstCheck(regression);
        });

        expect(screen.queryByTestId('editPipelineFlyoutPipelineErrors')).not.toBeInTheDocument();
        expect(screen.queryByTestId('editPipelineFlyoutChecking')).not.toBeInTheDocument();
      });
    });

    it.each([
      ['a save', 'editPipelineFlyoutSaveButton'],
      ['a switch to the Table', 'tab-table'],
    ])(
      'drops the types of a pipeline rejected by %s once its text is undone',
      async (_trigger, target) => {
        mockApplyEdits.mockResolvedValueOnce(
          failure(valueError('test.field', 'out_of_range'), LOCKED_TEXT_ERROR)
        );
        renderFlyout({ tab: 'pipeline' });
        const originalText = screen.getByTestId('code-editor').textContent ?? '';

        setEditorText({
          processors: [
            { set: { field: 'test.field', value: 'test_value' } },
            generatedConvert('test.field', 'long'),
          ],
        });
        await userEvent.click(
          target === 'tab-table'
            ? screen.getByRole('tab', { name: 'Table' })
            : screen.getByTestId(target)
        );

        // A hand-added generated processor is read as a type change.
        expect(mockApplyEdits).toHaveBeenLastCalledWith(
          expect.objectContaining({ changes: [{ name: 'test.field', type: 'long' }] })
        );
        expect(await screen.findByTestId('editPipelineFlyoutFieldErrors')).toHaveTextContent(
          'out of range for long'
        );
        expect(mockSelectPipelineTab).not.toHaveBeenCalled();

        // The rejected text's types aren't staged, so the undo leaves nothing to save.
        setEditorText(originalText);
        expect(screen.getByTestId('editPipelineFlyoutSaveButton')).toBeDisabled();
        await waitFor(
          () =>
            expect(screen.queryByTestId('editPipelineFlyoutFieldErrors')).not.toBeInTheDocument(),
          { timeout: 2000 }
        );
        expect(mockApplyEdits).toHaveBeenCalledTimes(1);
      }
    );

    describe('when the pipeline stops producing approved fields', () => {
      const removedFields = ['test.number'];

      beforeEach(() => {
        mockResults(
          createMockResults({
            approved_field_types: [{ name: 'test.number', type: 'long' }],
            data_stream_approved: true,
          })
        );
        mockApplyEdits.mockImplementation(
          async ({
            dryRun,
            acknowledgeBreakingChanges,
            ingestPipeline,
          }: {
            dryRun: boolean;
            acknowledgeBreakingChanges?: boolean;
            ingestPipeline: string;
          }) => {
            if (dryRun) {
              return {
                status: 'preview',
                dropped_field_types: [],
                removed_approved_fields: removedFields,
                ...createMockResults({ ingest_pipeline: JSON.parse(ingestPipeline) }),
              };
            }
            if (!acknowledgeBreakingChanges) {
              return {
                status: 'failure',
                field_errors: [],
                removed_approved_fields: removedFields,
              };
            }
            return {
              status: 'saved',
              dropped_field_types: [],
              removed_approved_fields: removedFields,
              ...createMockResults(),
            };
          }
        );
      });

      it('warns about the removed fields on the pipeline tab, not the table', async () => {
        const { showTab } = renderFlyout({ tab: 'pipeline' });

        await userEvent.click(screen.getByTestId('code-editor-change'));
        await showTab('table');
        expect(screen.queryByTestId('editPipelineFlyoutBreakingChanges')).not.toBeInTheDocument();

        await showTab('pipeline');
        const callout = screen.getByTestId('editPipelineFlyoutBreakingChanges');
        expect(callout).toHaveTextContent('Fields from an approved version are missing');
        expect(callout).toHaveTextContent(
          'The ingest pipeline no longer produces test.number. Searches, dashboards, and rules that use this field might stop finding new data.'
        );
      });

      it('asks for confirmation, keeps the draft on cancel, and resends with the acknowledgement', async () => {
        const onClose = jest.fn();
        renderFlyout({ tab: 'pipeline', onClose });

        await userEvent.click(screen.getByTestId('code-editor-change'));
        await userEvent.click(screen.getByTestId('editPipelineFlyoutSaveButton'));
        let modal = await screen.findByTestId('editPipelineFlyoutBreakingChangesModal');
        expect(modal).toHaveTextContent('Save changes that might break existing data?');
        expect(modal).toHaveTextContent('test.number');

        await userEvent.click(within(modal).getByRole('button', { name: 'Cancel' }));
        expect(
          screen.queryByTestId('editPipelineFlyoutBreakingChangesModal')
        ).not.toBeInTheDocument();
        expect(screen.getByTestId('code-editor')).toHaveTextContent('"updated"');
        expect(mockApplyEdits).toHaveBeenCalledTimes(1);
        expect(onClose).not.toHaveBeenCalled();

        await userEvent.click(screen.getByTestId('editPipelineFlyoutSaveButton'));
        modal = await screen.findByTestId('editPipelineFlyoutBreakingChangesModal');
        await userEvent.click(within(modal).getByRole('button', { name: 'Save anyway' }));

        expect(mockApplyEdits).toHaveBeenLastCalledWith(
          expect.objectContaining({ dryRun: false, acknowledgeBreakingChanges: true })
        );
        expect(onClose).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('switching tabs', () => {
    it('opens the Table without a preview when nothing changed', async () => {
      renderFlyout({ tab: 'pipeline' });

      await userEvent.click(screen.getByRole('tab', { name: 'Table' }));

      await waitFor(() => expect(mockSelectPipelineTab).toHaveBeenCalledWith('table'));
      expect(mockApplyEdits).not.toHaveBeenCalled();
    });

    it('adds a generated convert for a staged type when the pipeline tab opens', async () => {
      const { rerender } = renderFlyout();

      await stageType('test.number', 'keyword');
      await userEvent.click(screen.getByRole('tab', { name: 'Ingest pipeline' }));

      expect(mockSelectPipelineTab).toHaveBeenCalledWith('pipeline');
      expect(mockReportEditPipelineTabOpened).toHaveBeenCalled();
      mockUIState.selectedPipelineTab = 'pipeline';
      rerender();

      const editor = screen.getByTestId('code-editor');
      expect(editor).toHaveTextContent('automatic_import_field_type:test.number');
      expect(editor).toHaveTextContent('"type": "string"');
      expect(mockApplyEdits).not.toHaveBeenCalled();

      // Saving the type change from here isn't reported as a pipeline edit.
      await userEvent.click(screen.getByTestId('editPipelineFlyoutSaveButton'));
      expect(mockApplyEdits).toHaveBeenCalledWith(expect.objectContaining({ dryRun: false }));
      expect(mockReportPipelineEdited).not.toHaveBeenCalled();
    });

    it.each([
      [
        'stays on the pipeline tab when the edited pipeline fails on more samples',
        {
          status: 'failure',
          field_errors: [],
          pipeline_errors: {
            failed_samples: 2,
            baseline_failed_samples: 0,
            error_groups: [{ error: 'field [x] not present', count: 2, example_sample: '{}' }],
          },
        },
        'pipeline',
        'editPipelineFlyoutPipelineErrors',
        'field [x] not present (2 samples)',
      ],
      [
        'stays on the pipeline tab for field errors only the pipeline can fix',
        failure({ name: 'test.number', issue: 'duplicate_generated_processor' }),
        'pipeline',
        'editPipelineFlyoutFieldErrors',
        'test.number: This field’s generated processor has an unsupported edit. Undo the edit or remove the processor.',
      ],
      [
        'opens the Table when another field type can fix the preview errors',
        failure(valueError('test.number', 'convert_failed')),
        'table',
        'mappingEditorServerErrors',
        'Check the type of test.number.',
      ],
    ])(
      'previews pipeline edits before the Table: %s',
      async (_name, response, tab, testSubj, text) => {
        mockApplyEdits.mockResolvedValue(response);
        const { rerender } = renderFlyout({ tab: 'pipeline' });

        await userEvent.click(screen.getByTestId('code-editor-change'));
        await userEvent.click(screen.getByRole('tab', { name: 'Table' }));

        expect(mockApplyEdits).toHaveBeenCalledWith(
          expect.objectContaining({
            ingestPipeline: expect.stringContaining('"updated"'),
            changes: [],
            dryRun: true,
          })
        );
        if (tab === 'pipeline') {
          expect(await screen.findByTestId(testSubj)).toHaveTextContent(text);
          expect(mockSelectPipelineTab).not.toHaveBeenCalled();
          return;
        }
        await waitFor(() => expect(mockSelectPipelineTab).toHaveBeenCalledWith('table'));
        mockUIState.selectedPipelineTab = 'table';
        rerender();
        expect(screen.getByTestId(testSubj)).toHaveTextContent(text);
      }
    );

    it('treats a saved type edit as clean, including after picking it again', async () => {
      mockResults(
        createMockResults({
          field_type_overrides: [{ name: 'test.number', type: 'long', original_type: 'keyword' }],
          ingest_pipeline: { processors: [generatedConvert('test.number', 'long')] },
        })
      );
      const { showTab } = renderFlyout();

      expect(screen.queryByText(/Edited from/)).not.toBeInTheDocument();
      expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();

      await stageType('test.number', 'double');
      await stageType('test.number', 'long');
      expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
      expect(screen.getByTestId('mappingEditorApplyButton')).toBeDisabled();

      // Reverting, rebuilding the pipeline, then picking the saved type again still saves it.
      await stageType('test.number', 'keyword');
      await stageType('test.field', 'text');
      await showTab('pipeline');
      await showTab('table');
      await stageType('test.number', 'long');
      await userEvent.click(screen.getByTestId('mappingEditorApplyButton'));

      expect(mockApplyEdits).toHaveBeenLastCalledWith(
        expect.objectContaining({
          dryRun: false,
          changes: expect.arrayContaining([{ name: 'test.number', type: 'long' }]),
        })
      );
    });

    it('sends a revert while the pipeline text still has its generated processor', async () => {
      const { showTab } = renderFlyout();
      await stageType('test.number', 'keyword');
      await stageType('test.field', 'text');

      await showTab('pipeline');
      expect(screen.getByTestId('code-editor')).toHaveTextContent(
        'automatic_import_field_type:test.number'
      );
      await showTab('table');
      await stageType('test.number', 'long');
      await userEvent.click(screen.getByTestId('mappingEditorApplyButton'));

      expect(mockApplyEdits).toHaveBeenLastCalledWith(
        expect.objectContaining({
          dryRun: false,
          changes: expect.arrayContaining([{ name: 'test.number', type: 'long' }]),
        })
      );
    });

    it('drops a revert once the pipeline rebuild removes its processor', async () => {
      const { showTab } = renderFlyout();

      await stageType('test.number', 'keyword');
      await showTab('pipeline');
      await showTab('table');
      await stageType('test.number', 'long');
      await showTab('pipeline');
      expect(screen.getByTestId('code-editor')).not.toHaveTextContent(
        'automatic_import_field_type:test.number'
      );

      await userEvent.click(screen.getByTestId('code-editor-change'));
      await userEvent.click(screen.getByTestId('editPipelineFlyoutSaveButton'));

      expect(lastRequest().dryRun).toBe(false);
      expect(lastRequest().changes).not.toContainEqual({ name: 'test.number', type: 'long' });
    });

    it('keeps hand edits when a revert leaves nothing staged, and previews them', async () => {
      mockApplyEdits.mockResolvedValueOnce(failure(valueError('test.number', 'convert_failed')));
      const { showTab } = renderFlyout({ tab: 'pipeline' });

      setEditorText({
        processors: [
          { set: { field: 'hand.edit', value: 'kept' } },
          generatedConvert('test.number', 'string'),
        ],
      });
      await showTab('table');
      await userEvent.click(screen.getByTestId('mappingEditorInlineTypeSelect-test.number'));
      await userEvent.click(screen.getByTestId('mappingEditorTypeOption-long'));
      await showTab('pipeline');

      expect(screen.getByTestId('code-editor')).toHaveTextContent('hand.edit');
      expect(screen.getByTestId('code-editor')).not.toHaveTextContent(
        'automatic_import_field_type:test.number'
      );

      // The server can return a different pipeline than it was sent; the editor shows the server's.
      echoPreview({
        ingest_pipeline: { processors: [{ set: { field: 'hand.edit', value: 'from server' } }] },
      });
      await showTab('table');
      expect(mockApplyEdits).toHaveBeenCalledTimes(2);
      expect(mockApplyEdits).toHaveBeenLastCalledWith(
        expect.objectContaining({
          dryRun: true,
          ingestPipeline: expect.stringContaining('hand.edit'),
        })
      );
      await showTab('pipeline');
      expect(screen.getByTestId('code-editor')).toHaveTextContent('"value": "from server"');
    });

    it('sends the revert when the saved type is picked after a failed preview', async () => {
      mockApplyEdits.mockResolvedValueOnce(failure(valueError('test.number', 'convert_failed')));
      const { showTab } = renderFlyout({ tab: 'pipeline' });

      await userEvent.click(screen.getByTestId('code-editor-change'));
      await showTab('table');
      await userEvent.click(screen.getByTestId('mappingEditorInlineTypeSelect-test.number'));
      await userEvent.click(screen.getByTestId('mappingEditorTypeOption-long'));
      await userEvent.click(screen.getByTestId('mappingEditorApplyButton'));

      expect(mockApplyEdits).toHaveBeenLastCalledWith(
        expect.objectContaining({
          dryRun: false,
          changes: expect.arrayContaining([{ name: 'test.number', type: 'long' }]),
        })
      );
    });

    it('keeps a type picked against a new inferred type through a pipeline rebuild', async () => {
      echoPreview({
        field_type_overrides: [{ name: 'test.number', type: 'long', original_type: 'double' }],
      });
      const { showTab } = renderFlyout({ tab: 'pipeline' });

      await userEvent.click(screen.getByTestId('code-editor-change'));
      await showTab('table');
      await showTab('pipeline');

      expect(screen.getByTestId('editPipelineFlyoutSaveButton')).toBeEnabled();
      await userEvent.click(screen.getByTestId('editPipelineFlyoutSaveButton'));

      expect(mockApplyEdits).toHaveBeenLastCalledWith(
        expect.objectContaining({
          dryRun: false,
          changes: expect.arrayContaining([{ name: 'test.number', type: 'long' }]),
        })
      );
    });

    it('keeps a full editing session consistent across both tabs', async () => {
      const { showTab } = renderFlyout();
      mockApplyEdits.mockImplementationOnce(
        async ({ ingestPipeline }: { ingestPipeline: string }) => {
          const results = createMockResults({ ingest_pipeline: JSON.parse(ingestPipeline) });
          return {
            status: 'preview',
            dropped_field_types: [],
            ...results,
            field_mapping: results.field_mapping.map((mapping) =>
              mapping.name === 'test.number' ? { ...mapping, type: 'keyword' } : mapping
            ),
            field_type_overrides: [{ name: 'test.number', type: 'keyword', original_type: 'long' }],
          };
        }
      );

      // Stage a type, then hand-edit the pipeline that now converts it.
      await stageType('test.number', 'keyword');
      await showTab('pipeline');
      const pipeline = JSON.parse(screen.getByTestId('code-editor').textContent ?? '');
      setEditorText({
        ...pipeline,
        processors: [...pipeline.processors, { set: { field: 'hand.edit', value: 'kept' } }],
      });

      // Preview it, revert the type on the Table, and come back.
      await showTab('table');
      await stageType('test.number', 'long');
      await showTab('pipeline');
      const editor = screen.getByTestId('code-editor');
      expect(editor).toHaveTextContent('hand.edit');
      expect(editor).not.toHaveTextContent('automatic_import_field_type:test.number');

      await userEvent.click(screen.getByTestId('editPipelineFlyoutSaveButton'));
      const request = lastRequest();
      expect(request.dryRun).toBe(false);
      expect(request.ingestPipeline).toContain('hand.edit');
      expect(request.ingestPipeline).not.toContain('automatic_import_field_type:test.number');
      expect(request.changes).toContainEqual({ name: 'test.number', type: 'long' });
    });

    it('keeps unsaved pipeline text through a refetch, and follows saves once a refetch matches it', async () => {
      const withPipeline = (value: string, version?: string) =>
        mockResults(
          createMockResults({
            ingest_pipeline: { processors: [{ set: { field: 'test.field', value } }] },
            ...(version ? { version } : {}),
          })
        );
      const { rerender } = renderFlyout({ tab: 'pipeline' });

      await userEvent.click(screen.getByTestId('code-editor-change'));
      const editedText = screen.getByTestId('code-editor').textContent;
      withPipeline('refetched');
      rerender();
      expect(screen.getByTestId('code-editor').textContent).toBe(editedText);

      // Someone else saves the same pipeline, then a further change.
      setEditorText(
        JSON.stringify({ processors: [{ set: { field: 'test.field', value: 'mine' } }] }, null, 2)
      );
      withPipeline('mine', 'v2');
      rerender();
      withPipeline('theirs', 'v3');
      rerender();

      expect(screen.getByTestId('code-editor')).toHaveTextContent('theirs');
      expect(screen.getByTestId('editPipelineFlyoutSaveButton')).toBeDisabled();
    });

    it('follows refetched versions until editing starts, then saves against that version', async () => {
      const { rerender } = renderFlyout({ tab: 'pipeline' });

      mockResults(createMockResults({ version: 'WzIsMV0=' }));
      rerender();
      await userEvent.click(screen.getByTestId('code-editor-change'));
      mockResults(createMockResults({ version: 'WzMsMV0=' }));
      rerender();
      await userEvent.click(screen.getByTestId('editPipelineFlyoutSaveButton'));

      expect(mockApplyEdits).toHaveBeenLastCalledWith(
        expect.objectContaining({ dryRun: false, version: 'WzIsMV0=' })
      );
    });

    describe('undoing pipeline text whose preview failed', () => {
      const STAGED_TYPE_ERROR = valueError('test.number', 'convert_failed');

      /** Stages a type, then fails a preview of edited text with an error only the pipeline can fix. */
      const failPreviewOfEditedText = async (recheck: unknown) => {
        const flyout = renderFlyout();
        await stageType('test.number', 'short');
        await flyout.showTab('pipeline');
        const syncedText = screen.getByTestId('code-editor').textContent ?? '';

        mockApplyEdits
          .mockResolvedValueOnce(failure(STAGED_TYPE_ERROR, LOCKED_TEXT_ERROR))
          .mockResolvedValueOnce(recheck);
        await userEvent.click(screen.getByTestId('code-editor-change'));
        await userEvent.click(screen.getByRole('tab', { name: 'Table' }));
        expect(await screen.findByTestId('editPipelineFlyoutFieldErrors')).toHaveTextContent(
          'test.text'
        );
        expect(mockSelectPipelineTab).not.toHaveBeenCalledWith('table');
        return { ...flyout, syncedText };
      };

      it('rechecks the staged types once typing stops', async () => {
        const { syncedText } = await failPreviewOfEditedText(failure(STAGED_TYPE_ERROR));

        setEditorText(syncedText);

        await waitFor(() => expect(mockApplyEdits).toHaveBeenCalledTimes(2), { timeout: 2000 });
        expect(mockApplyEdits).toHaveBeenLastCalledWith(
          expect.objectContaining({
            dryRun: true,
            changes: [{ name: 'test.number', type: 'short' }],
          })
        );
        await waitFor(() =>
          expect(screen.getByTestId('editPipelineFlyoutFieldErrors')).not.toHaveTextContent(
            'test.text'
          )
        );
        expect(screen.getByTestId('editPipelineFlyoutFieldErrors')).toHaveTextContent(
          'test.number'
        );

        // The recheck already covers the restored text, so the Table opens without another one.
        fireEvent.click(screen.getByRole('tab', { name: 'Table' }));
        await waitFor(() => expect(mockSelectPipelineTab).toHaveBeenCalledWith('table'));
        expect(mockApplyEdits).toHaveBeenCalledTimes(2);
      });

      it('rechecks the staged types when the Table opens before the check runs', async () => {
        const { rerender, syncedText } = await failPreviewOfEditedText(
          failure({ name: 'test.number', issue: 'mixed_array_shape' })
        );

        // Switching right after the undo cancels its check before it can run. The staged type's
        // error needs a pipeline fix elsewhere, but its picker can revert it, so the Table opens.
        setEditorText(syncedText);
        fireEvent.click(screen.getByRole('tab', { name: 'Table' }));

        await waitFor(() => expect(mockSelectPipelineTab).toHaveBeenCalledWith('table'));
        expect(mockApplyEdits).toHaveBeenCalledTimes(2);
        expect(mockApplyEdits).toHaveBeenLastCalledWith(
          expect.objectContaining({
            dryRun: true,
            changes: [{ name: 'test.number', type: 'short' }],
          })
        );
        mockUIState.selectedPipelineTab = 'table';
        rerender();
        expect(screen.getByTestId('mappingEditorServerErrors')).not.toHaveTextContent('test.text');
      });
    });

    it('keeps a rejected Table save’s errors when pipeline text is edited and undone', async () => {
      mockApplyEdits.mockResolvedValueOnce(failure(valueError('test.number', 'convert_failed')));
      const { rerender } = renderFlyout();

      await stageType('test.number', 'short');
      await userEvent.click(screen.getByTestId('mappingEditorApplyButton'));
      expect(await screen.findByTestId('mappingEditorServerErrors')).toBeInTheDocument();

      await userEvent.click(screen.getByRole('tab', { name: 'Ingest pipeline' }));
      mockUIState.selectedPipelineTab = 'pipeline';
      rerender();
      expect(screen.getByTestId('editPipelineFlyoutFieldErrors')).toBeInTheDocument();

      mockEditorValue.current = screen.getByTestId('code-editor').textContent ?? '';
      fireEvent.click(screen.getByTestId('code-editor-change'));
      fireEvent.click(screen.getByTestId('code-editor-set'));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      });

      expect(screen.getByTestId('editPipelineFlyoutFieldErrors')).toBeInTheDocument();
      expect(mockApplyEdits).toHaveBeenCalledTimes(1);
    });
  });

  describe('closing', () => {
    it('closes right away when nothing changed', async () => {
      const onClose = jest.fn();
      renderFlyout({ onClose });

      await userEvent.click(screen.getByRole('button', { name: /close/i }));

      expect(onClose).toHaveBeenCalled();
    });

    it.each([
      ['pipeline text', 'pipeline'],
      ['field type changes', 'table'],
    ] as const)('warns before discarding unsaved %s', async (_change, tab) => {
      const onClose = jest.fn();
      renderFlyout({ tab, onClose });

      if (tab === 'pipeline') {
        await userEvent.click(screen.getByTestId('code-editor-change'));
      } else {
        await stageType('test.number', 'short');
      }
      await userEvent.click(screen.getByRole('button', { name: /close/i }));

      expect(screen.getByText('You have unsaved changes in this editor.')).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});

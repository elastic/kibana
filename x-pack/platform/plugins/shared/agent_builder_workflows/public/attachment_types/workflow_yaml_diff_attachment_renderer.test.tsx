/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, renderHook } from '@testing-library/react';
import { useEuiTheme } from '@elastic/eui';
import React from 'react';

jest.mock('@kbn/code-editor', () => {
  const actual = jest.requireActual('@kbn/code-editor');
  return {
    CODE_EDITOR_DEFAULT_THEME_ID: actual.CODE_EDITOR_DEFAULT_THEME_ID,
    initializeRegisteredLanguagesTheme: jest.fn(),
    applyKbnCodeEditorChromeOverrides: jest.fn(() => ({ dispose: jest.fn() })),
    monaco: {
      ...actual.monaco,
      editor: {
        ...actual.monaco.editor,
        createModel: jest.fn(() => ({ dispose: jest.fn() })),
        createDiffEditor: jest.fn(() => ({
          setModel: jest.fn(),
          updateOptions: jest.fn(),
          getContainerDomNode: jest.fn(() => document.createElement('div')),
          getModifiedEditor: jest.fn(() => ({ layout: jest.fn() })),
          dispose: jest.fn(),
        })),
      },
    },
  };
});

jest.mock('@kbn/workflows-ui', () => {
  const actual = jest.requireActual('@kbn/workflows-ui');
  return {
    ...actual,
    computeWorkflowYamlDiffStats: jest.fn(actual.computeWorkflowYamlDiffStats),
  };
});

// Import after mocks so the mocked module is used

import { monaco } from '@kbn/code-editor';
import { computeWorkflowYamlDiffStats } from '@kbn/workflows-ui';

import { workflowYamlDiffAttachmentUiDefinition } from './workflow_yaml_diff_attachment_renderer';

const mockedComputeStats = computeWorkflowYamlDiffStats as jest.MockedFunction<
  typeof computeWorkflowYamlDiffStats
>;

const makeAttachment = (
  overrides: Partial<{ beforeYaml: string; afterYaml: string; name: string }> = {}
) => ({
  id: 'diff-1',
  type: 'workflow.yaml.diff',
  data: {
    beforeYaml: overrides.beforeYaml ?? 'name: original\nsteps: []\n',
    afterYaml: overrides.afterYaml ?? 'name: updated\nsteps: []\n',
    proposalId: 'prop-1',
    ...(overrides.name ? { name: overrides.name } : {}),
  },
});

describe('workflowYamlDiffAttachmentUiDefinition', () => {
  beforeEach(() => {
    mockedComputeStats.mockClear();
  });

  it('renders the header with the workflow name and +N -M line stats', () => {
    const attachment = makeAttachment({
      beforeYaml: 'a\nb\n',
      afterYaml: 'a\nc\nd\n',
      name: 'My workflow',
    });

    const { getByText } = render(
      <>
        {workflowYamlDiffAttachmentUiDefinition.renderInlineContent!({
          attachment,
          isSidebar: false,
        })}
      </>
    );

    expect(getByText('My workflow')).toBeInTheDocument();
    expect(getByText('+2')).toBeInTheDocument();
    expect(getByText('−1')).toBeInTheDocument();
  });

  it('falls back to the "Workflow" label when no name is present', () => {
    const attachment = makeAttachment();

    const { getByText } = render(
      <>
        {workflowYamlDiffAttachmentUiDefinition.renderInlineContent!({
          attachment,
          isSidebar: false,
        })}
      </>
    );

    expect(getByText('Workflow')).toBeInTheDocument();
  });

  it('computes diff stats exactly once per (beforeYaml, afterYaml) render — no wasted diff work', () => {
    const attachment = makeAttachment({ beforeYaml: 'a\nb\n', afterYaml: 'a\nc\n' });

    render(
      <>
        {workflowYamlDiffAttachmentUiDefinition.renderInlineContent!({
          attachment,
          isSidebar: false,
        })}
      </>
    );

    // Header stats + MonacoDiffViewer height estimation must share a single
    // computation — a second call would mean the memoization broke.
    expect(mockedComputeStats).toHaveBeenCalledTimes(1);
    expect(mockedComputeStats).toHaveBeenCalledWith('a\nb\n', 'a\nc\n');
  });

  it('does not recompute diff stats on rerender when inputs are stable', () => {
    const attachment = makeAttachment({ beforeYaml: 'a\nb\n', afterYaml: 'a\nc\n' });

    const { rerender } = render(
      <>
        {workflowYamlDiffAttachmentUiDefinition.renderInlineContent!({
          attachment,
          isSidebar: false,
        })}
      </>
    );

    rerender(
      <>
        {workflowYamlDiffAttachmentUiDefinition.renderInlineContent!({
          attachment,
          isSidebar: false,
        })}
      </>
    );

    expect(mockedComputeStats).toHaveBeenCalledTimes(1);
  });

  it('shows "No changes detected" and skips diff work when before === after', () => {
    const attachment = makeAttachment({ beforeYaml: 'same\n', afterYaml: 'same\n' });

    const { getByText } = render(
      <>
        {workflowYamlDiffAttachmentUiDefinition.renderInlineContent!({
          attachment,
          isSidebar: false,
        })}
      </>
    );

    expect(getByText('No changes detected')).toBeInTheDocument();
  });
  it('paints the header, editor and toggle bar plain, so they stand out on the recessed conversation', () => {
    const {
      result: {
        current: { euiTheme },
      },
    } = renderHook(() => useEuiTheme());
    // Enough changed lines to exceed the collapsed height, so the toggle bar shows.
    const afterYaml = Array.from({ length: 20 }, (_, index) => `line${index}`).join('\n');
    const attachment = makeAttachment({ beforeYaml: 'a\n', afterYaml });

    const { getByTestId } = render(
      <>
        {workflowYamlDiffAttachmentUiDefinition.renderInlineContent!({
          attachment,
          isSidebar: false,
        })}
      </>
    );

    const plain = { backgroundColor: euiTheme.colors.backgroundBasePlain };
    expect(getByTestId('workflowYamlDiffHeader')).toHaveStyle(plain);
    expect(getByTestId('workflowYamlDiffEditorWrapper')).toHaveStyle(plain);
    expect(getByTestId('workflowYamlDiffToggleBar')).toHaveStyle(plain);
  });
  it('hides the current-line box, which has no use in a read-only diff on a plain background', () => {
    render(
      <>
        {workflowYamlDiffAttachmentUiDefinition.renderInlineContent!({
          attachment: makeAttachment(),
          isSidebar: false,
        })}
      </>
    );

    expect(monaco.editor.createDiffEditor).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ renderLineHighlight: 'none' })
    );
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { of } from 'rxjs';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { analyticsServiceMock } from '@kbn/core/public/mocks';
import { chromeServiceMock } from '@kbn/core-chrome-browser-mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { Template, TemplateBody } from '@kbn/workflows-library';
import { TemplateDetail } from './template_detail';
import { WorkflowsUiServicesProvider } from '../../context';
import { createMockWorkflowsUiServices } from '../../context/__mocks__/mocks';
import { testQueryClientConfig } from '../../test_utils';
import { CATALOG_QUERY_KEY } from '../hooks/use_catalog';

const mockUseTemplate = jest.fn();
jest.mock('../hooks/use_template', () => ({
  useTemplate: (slug: string) => mockUseTemplate(slug),
}));

jest.mock('../../components', () => {
  const actual = jest.requireActual('../../components');

  return {
    ...actual,
    preloadWorkflowGraphCanvas: jest.fn(() => Promise.resolve()),
    ReactFlowProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    TypeIcon: () => <span data-test-subj="mockTypeIcon" />,
    WorkflowDetailBottomBar: ({
      onEditorViewChange,
    }: {
      onEditorViewChange: (view: 'graph' | 'yaml') => void;
    }) => (
      <div data-test-subj="mockWorkflowDetailBottomBar">
        <button
          type="button"
          data-test-subj="mockBottomBarYaml"
          onClick={() => onEditorViewChange('yaml')}
        />
        <button
          type="button"
          data-test-subj="mockBottomBarGraph"
          onClick={() => onEditorViewChange('graph')}
        />
      </div>
    ),
    WorkflowVisualEditorFlyout: ({
      target,
      onOpenInYaml,
      onRunStep,
      renderMoreMenuItems,
    }: {
      target: { yamlSnippet?: string };
      onOpenInYaml?: () => void;
      onRunStep?: () => void;
      renderMoreMenuItems?: () => JSX.Element[];
    }) => (
      <div data-test-subj="workflowVisualEditorFlyout">
        {target.yamlSnippet}
        {onRunStep ? (
          <button type="button" data-test-subj="workflowVisualEditorFlyoutRunStep" />
        ) : null}
        {renderMoreMenuItems ? (
          <button type="button" data-test-subj="workflowVisualEditorFlyoutMore" />
        ) : null}
        {onOpenInYaml ? (
          <button
            type="button"
            data-test-subj="workflowVisualEditorFlyoutOpenInYaml"
            onClick={onOpenInYaml}
          />
        ) : null}
      </div>
    ),
    WorkflowGraphCanvasWithoutProvider: ({
      onStepSelect,
      transformed,
    }: {
      transformed: { nodeRefs: Record<string, { kind: string }> };
      onStepSelect: (stepId: string) => void;
    }) => {
      const stepNodeId = Object.entries(transformed.nodeRefs).find(
        ([, ref]) => ref.kind === 'step'
      )?.[0];

      return (
        <button
          type="button"
          data-test-subj="mockWorkflowGraphCanvas"
          onClick={() => {
            if (stepNodeId) {
              onStepSelect(stepNodeId);
            }
          }}
        >
          {'Select step'}
        </button>
      );
    },
  };
});

// Stub the Monaco-backed preview so the test does not depend on the editor.
jest.mock('./template_yaml_preview', () => ({
  WorkflowYamlPreview: ({ yaml, 'data-test-subj': dataTestSubj }: any) => (
    <pre data-test-subj={dataTestSubj}>{yaml}</pre>
  ),
}));

// The install section has its own test (it needs kibana services and a query
// client); the stub exposes the preview-values and step callbacks and echoes
// the `previewYaml` prop so their wiring through TemplateDetail can be asserted.
jest.mock('./install_form', () => ({
  TemplateInstallSection: ({
    step,
    onStepChange,
    onPreviewValuesChange,
    previewYaml,
  }: {
    step: string;
    onStepChange: (step: 'details' | 'setup') => void;
    onPreviewValuesChange?: (values: Record<string, unknown>) => void;
    previewYaml: string;
  }) => (
    <div data-test-subj="mockInstallSection">
      <button
        type="button"
        data-test-subj="mockInstallSectionCommit"
        onClick={() => onPreviewValuesChange?.({ 'max-age': 42 })}
      />
      <button
        type="button"
        data-test-subj="mockInstallSectionSetup"
        onClick={() => onStepChange('setup')}
      />
      <pre data-test-subj="mockInstallSectionStep">{step}</pre>
      <pre data-test-subj="mockInstallSectionPreviewYaml">{previewYaml}</pre>
    </div>
  ),
}));

const RAW = `template-metadata:
  slug: my-template
  version: "1.2.0"
  name: "My Template"
  description: "Does useful things."
  solutions: [security]
  categories: [threat-intel, enrichment]
  install:
    form:
      - name: max-age
        inputType: number
        default: 7
triggers:
  - type: manual
steps:
  - name: notify
    type: slack.sendMessage
    with:
      maxAge: __install__.max-age
`;

const TEMPLATE_BODY: TemplateBody = {
  metadata: {
    slug: 'my-template',
    version: '1.2.0',
    availability: '>=9.5.0',
    name: 'My Template',
    description: 'Does useful things.',
    solutions: ['security'],
    categories: ['threat-intel', 'enrichment'],
    install: { form: [{ name: 'max-age', inputType: 'number', default: 7 }] },
  },
  body: {
    triggers: [{ type: 'manual', inputs: [{ name: 'max-age', type: 'number' }] }],
    steps: [{ name: 'notify', type: 'slack.sendMessage', with: { maxAge: '__install__.max-age' } }],
  },
  raw: RAW,
};

const LIBRARY_BACK = { href: '/app/workflows/library', label: 'Template Library' };

let analytics: ReturnType<typeof analyticsServiceMock.createAnalyticsServiceStart>;
let queryClient: QueryClient;

const withProviders = (
  ui: React.ReactElement,
  chrome = chromeServiceMock.createStartContract()
) => (
  <KibanaContextProvider services={{ analytics }}>
    <QueryClientProvider client={queryClient}>
      <MockAppHeaderProvider chrome={chrome}>
        <WorkflowsUiServicesProvider services={createMockWorkflowsUiServices()}>
          {ui}
        </WorkflowsUiServicesProvider>
      </MockAppHeaderProvider>
    </QueryClientProvider>
  </KibanaContextProvider>
);

const renderWithProviders = (
  ui: React.ReactElement,
  chrome = chromeServiceMock.createStartContract()
) => render(withProviders(ui, chrome));

const VIEWED_TEMPLATE = {
  templateSlug: 'my-template',
  templateVersion: '1.2.0',
  templateOrigin: 'catalog',
  solutions: ['security'],
};

const renderDetail = () => renderWithProviders(<TemplateDetail slug="my-template" />);

// The preview opens on the graph once the step registry is ready; switch it to YAML to read it.
const showYamlPreview = async () => {
  fireEvent.click(await screen.findByTestId('mockBottomBarYaml'));
  return screen.getByTestId('workflowLibraryTemplateDetailPreview-yaml');
};

describe('TemplateDetail', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    analytics = analyticsServiceMock.createAnalyticsServiceStart();
    queryClient = new QueryClient(testQueryClientConfig);
    mockUseTemplate.mockReturnValue({ data: TEMPLATE_BODY, isLoading: false, isError: false });
  });

  it('should render the name, description and version', () => {
    renderDetail();
    expect(screen.getByRole('heading', { name: 'My Template' })).toBeInTheDocument();
    expect(screen.getByText('Does useful things.')).toBeInTheDocument();
    expect(screen.getByTestId('workflowLibraryTemplateDetail-version')).toHaveTextContent('1.2.0');
  });

  it('links to the template source and prefills the issue form with template details', () => {
    mockUseTemplate.mockReturnValue({
      data: {
        ...TEMPLATE_BODY,
        metadata: { ...TEMPLATE_BODY.metadata, name: 'My Template & Slack #1' },
      },
      isLoading: false,
      isError: false,
    });
    renderDetail();

    const reportLink = screen.getByRole('link', { name: 'Report an issue with this template' });
    const url = new URL(reportLink.getAttribute('href') ?? '');
    expect(url.origin + url.pathname).toBe('https://github.com/elastic/workflows/issues/new');
    expect(url.searchParams.get('template')).toBe('template_issue.yml');
    expect(url.searchParams.get('title')).toBe('[Template issue]: My Template & Slack #1');
    expect(url.searchParams.get('template_details')).toBe(
      'Name: My Template & Slack #1\n' +
        'Slug: my-template\n' +
        'Version: 1.2.0\n' +
        'Availability: >=9.5.0\n' +
        'Source: https://github.com/elastic/workflows/blob/main/library/workflows/my-template/my-template.yaml'
    );
    expect(screen.getByRole('link', { name: 'Edit this template' })).toHaveAttribute(
      'href',
      'https://github.com/elastic/workflows/edit/main/library/workflows/my-template/my-template.yaml'
    );
  });

  it('should render the solution logo and localized tag badges under the title', () => {
    renderDetail();
    expect(screen.getByText('Solutions')).toBeInTheDocument();
    // Solutions render as product logos (name shown on hover), not text.
    expect(
      screen.getByTestId('workflowLibraryTemplateDetail-solution-security')
    ).toBeInTheDocument();
    // Categories render as tags under the title, using the localized vocabulary name.
    const tags = screen.getByTestId('workflowLibraryTemplateDetail-tags');
    expect(within(tags).getByText('Threat intelligence')).toBeInTheDocument();
    expect(within(tags).getByText('Enrichment')).toBeInTheDocument();
  });

  it('should call onLoaded with the loaded template', () => {
    const onLoaded = jest.fn();
    renderWithProviders(<TemplateDetail slug="my-template" onLoaded={onLoaded} />);
    expect(onLoaded).toHaveBeenCalledWith(TEMPLATE_BODY);
  });

  it('should pass rendered YAML (metadata stripped, install default applied) to the preview', async () => {
    renderDetail();
    const preview = await showYamlPreview();
    expect(preview).not.toHaveTextContent('template-metadata');
    expect(preview.textContent).toContain('maxAge: 7');
    expect(preview.textContent).not.toContain('__install__');
  });

  it('should re-render the preview with values committed from the install section', async () => {
    renderDetail();

    fireEvent.click(screen.getByTestId('mockInstallSectionCommit'));

    const preview = await showYamlPreview();
    expect(preview.textContent).toContain('maxAge: 42');
    expect(preview.textContent).not.toContain('maxAge: 7');
  });

  it('should pass the preview YAML into the install section (so Remix hands over what the preview shows)', async () => {
    renderDetail();

    fireEvent.click(screen.getByTestId('mockInstallSectionCommit'));

    const sectionYaml = screen.getByTestId('mockInstallSectionPreviewYaml');
    expect(sectionYaml.textContent).toContain('maxAge: 42');
    expect(sectionYaml.textContent).toBe((await showYamlPreview()).textContent);
  });

  it('should swap the metadata block for the setup header on the setup step', () => {
    renderDetail();
    expect(screen.queryByTestId('workflowLibraryTemplateDetail-setupHeader')).toBeNull();

    fireEvent.click(screen.getByTestId('mockInstallSectionSetup'));

    const setupHeader = screen.getByTestId('workflowLibraryTemplateDetail-setupHeader');
    expect(
      within(setupHeader).getByRole('heading', { name: 'Setup workflow' })
    ).toBeInTheDocument();
    expect(within(setupHeader).getByText('For My Template')).toBeInTheDocument();
    expect(screen.getByTestId('mockInstallSectionStep')).toHaveTextContent('setup');
    // The summary is gone, the preview stays.
    expect(screen.queryByTestId('workflowLibraryTemplateDetail-tags')).toBeNull();
    expect(screen.queryByTestId('workflowLibraryTemplateDetail-version')).toBeNull();
    expect(screen.getByTestId('workflowLibraryTemplateDetailPreview')).toBeInTheDocument();
  });

  it('should return to the template summary from the setup step, keeping the committed values', async () => {
    renderWithProviders(<TemplateDetail slug="my-template" back={LIBRARY_BACK} />);

    const backButton = () => screen.getByTestId('workflowLibraryTemplateDetailBackButton');
    expect(backButton()).toHaveTextContent('Back to Template Library');
    expect(backButton()).toHaveAttribute('href', LIBRARY_BACK.href);

    fireEvent.click(screen.getByTestId('mockInstallSectionCommit'));
    fireEvent.click(screen.getByTestId('mockInstallSectionSetup'));

    // The host's back target is replaced by one that returns to the summary.
    expect(backButton()).toHaveTextContent('Back to My Template');
    fireEvent.click(backButton());

    expect(screen.getByRole('heading', { name: 'My Template' })).toBeInTheDocument();
    expect(backButton()).toHaveTextContent('Back to Template Library');
    expect(screen.getByTestId('mockInstallSectionStep')).toHaveTextContent('details');
    expect((await showYamlPreview()).textContent).toContain('maxAge: 42');
  });

  it('should register a step-aware back in the Chrome header instead of the in-page link in project chrome', () => {
    const chrome = chromeServiceMock.createStartContract();
    chrome.getChromeStyle.mockReturnValue('project');
    chrome.getChromeStyle$.mockReturnValue(of('project'));
    renderWithProviders(<TemplateDetail slug="my-template" back={LIBRARY_BACK} />, chrome);

    expect(screen.queryByTestId('workflowLibraryTemplateDetailBackButton')).toBeNull();
    expect(chrome.appHeader.set).toHaveBeenLastCalledWith({ back: LIBRARY_BACK });

    fireEvent.click(screen.getByTestId('mockInstallSectionSetup'));

    const setupBack = chrome.appHeader.set.mock.lastCall?.[0].back;
    expect(setupBack).toEqual(expect.objectContaining({ label: 'My Template' }));

    const preventDefault = jest.fn();
    act(() => {
      if (setupBack) {
        setupBack.onClick?.({ preventDefault } as unknown as React.MouseEvent);
      }
    });

    expect(preventDefault).toHaveBeenCalled();
    expect(screen.getByTestId('mockInstallSectionStep')).toHaveTextContent('details');
    expect(chrome.appHeader.set).toHaveBeenLastCalledWith({ back: LIBRARY_BACK });
  });

  it('should show the selected step YAML in a read-only graph flyover', async () => {
    renderDetail();

    fireEvent.click(await screen.findByTestId('mockWorkflowGraphCanvas'));

    expect(
      screen.getByTestId('workflowLibraryTemplateDetailPreview-stepFlyout')
    ).toBeInTheDocument();
    expect(screen.getByTestId('workflowVisualEditorFlyout')).toHaveTextContent('name: notify');
    expect(screen.getByTestId('workflowVisualEditorFlyout')).toHaveTextContent(
      'type: slack.sendMessage'
    );
    expect(screen.queryByTestId('workflowVisualEditorFlyoutRunStep')).toBeNull();
    expect(screen.queryByTestId('workflowVisualEditorFlyoutMore')).toBeNull();
    fireEvent.click(screen.getByTestId('workflowVisualEditorFlyoutOpenInYaml'));

    expect(screen.getByTestId('workflowLibraryTemplateDetailPreview-yaml')).toBeInTheDocument();
  });

  it('should render a loading spinner while loading', () => {
    mockUseTemplate.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    renderDetail();
    expect(screen.getByTestId('workflowLibraryTemplateDetail-loading')).toBeInTheDocument();
  });

  it('should render an error callout on failure', () => {
    mockUseTemplate.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      isLoadingError: true,
    });
    renderDetail();
    expect(screen.getByTestId('workflowLibraryTemplateDetail-error')).toBeInTheDocument();
  });

  it('should keep the loaded template and its install section when a background refetch fails', () => {
    const { rerender } = renderDetail();
    fireEvent.click(screen.getByTestId('mockInstallSectionSetup'));
    const installSection = screen.getByTestId('mockInstallSection');

    // React Query keeps the data of a failed refetch.
    mockUseTemplate.mockReturnValue({
      data: TEMPLATE_BODY,
      isLoading: false,
      isError: true,
      isLoadingError: false,
      isRefetchError: true,
    });
    rerender(withProviders(<TemplateDetail slug="my-template" />));

    expect(screen.queryByTestId('workflowLibraryTemplateDetail-error')).toBeNull();
    // The same element: the install form and its values were not unmounted.
    expect(screen.getByTestId('mockInstallSection')).toBe(installSection);
    expect(screen.getByTestId('mockInstallSectionStep')).toHaveTextContent('setup');
  });

  it('should render an in-memory template without fetching by slug', () => {
    // No slug and no fetch result — the query must not be consulted.
    mockUseTemplate.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: true,
      isLoadingError: true,
    });

    renderWithProviders(<TemplateDetail template={TEMPLATE_BODY} installMode="custom" />);
    expect(
      screen.queryByRole('link', { name: 'Report an issue with this template' })
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Edit this template' })).not.toBeInTheDocument();

    expect(mockUseTemplate).toHaveBeenCalledWith(undefined);
    expect(screen.getByRole('heading', { name: 'My Template' })).toBeInTheDocument();
    expect(screen.getByTestId('workflowLibraryTemplateDetailPreview')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowLibraryTemplateDetail-loading')).toBeNull();
    expect(screen.queryByTestId('workflowLibraryTemplateDetail-error')).toBeNull();
  });

  describe('telemetry', () => {
    it('reports one view of a catalog template, even when it renders again', () => {
      const { rerender } = renderDetail();
      rerender(withProviders(<TemplateDetail slug="my-template" />));

      expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
      expect(analytics.reportEvent).toHaveBeenCalledWith(
        'workflows_template_viewed',
        VIEWED_TEMPLATE
      );
    });

    it('reports no view until the template has loaded', () => {
      mockUseTemplate.mockReturnValue({ data: undefined, isLoading: true, isError: false });
      renderDetail();

      expect(analytics.reportEvent).not.toHaveBeenCalled();
    });

    it('reports an imported file with the slug the cached catalog lists', () => {
      queryClient.setQueryData<Template[]>(CATALOG_QUERY_KEY, [
        { slug: 'my-template', version: '1.2.0', solutions: ['security'] } as Template,
      ]);

      renderWithProviders(<TemplateDetail template={TEMPLATE_BODY} installMode="custom" />);

      expect(analytics.reportEvent).toHaveBeenCalledWith('workflows_template_viewed', {
        ...VIEWED_TEMPLATE,
        templateOrigin: 'import',
      });
    });

    it('reports an imported file the cached catalog does not list as `custom`', () => {
      queryClient.setQueryData<Template[]>(CATALOG_QUERY_KEY, []);

      renderWithProviders(<TemplateDetail template={TEMPLATE_BODY} installMode="custom" />);

      expect(analytics.reportEvent).toHaveBeenCalledWith('workflows_template_viewed', {
        templateSlug: 'custom',
        templateOrigin: 'import',
      });
    });

    it('reports switching the preview, but not choosing the view already shown', async () => {
      renderDetail();

      fireEvent.click(await screen.findByTestId('mockBottomBarGraph'));
      fireEvent.click(screen.getByTestId('mockBottomBarYaml'));
      fireEvent.click(screen.getByTestId('mockBottomBarGraph'));

      expect(analytics.reportEvent).toHaveBeenCalledWith('workflows_template_preview_changed', {
        ...VIEWED_TEMPLATE,
        previewView: 'yaml',
      });
      expect(analytics.reportEvent).toHaveBeenCalledWith('workflows_template_preview_changed', {
        ...VIEWED_TEMPLATE,
        previewView: 'graph',
      });
      expect(analytics.reportEvent).toHaveBeenCalledTimes(3);
    });

    it('reports the GitHub link clicks of a catalog template', () => {
      renderDetail();

      fireEvent.click(screen.getByRole('link', { name: 'Report an issue with this template' }));
      fireEvent.click(screen.getByRole('link', { name: 'Edit this template' }));

      expect(analytics.reportEvent).toHaveBeenCalledWith('workflows_template_link_clicked', {
        link: 'report_issue',
        ...VIEWED_TEMPLATE,
      });
      expect(analytics.reportEvent).toHaveBeenCalledWith('workflows_template_link_clicked', {
        link: 'edit_template',
        ...VIEWED_TEMPLATE,
      });
    });

    it('reports opening a step in the YAML preview from the graph as a preview change', async () => {
      renderDetail();

      fireEvent.click(await screen.findByTestId('mockWorkflowGraphCanvas'));
      fireEvent.click(screen.getByTestId('workflowVisualEditorFlyoutOpenInYaml'));

      expect(analytics.reportEvent).toHaveBeenCalledWith('workflows_template_preview_changed', {
        ...VIEWED_TEMPLATE,
        previewView: 'yaml',
      });
    });
  });
});

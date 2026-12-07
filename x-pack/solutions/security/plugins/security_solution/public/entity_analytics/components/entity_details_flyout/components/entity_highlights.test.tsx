/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { InferenceConnectorType } from '@kbn/inference-common';
import type { Entity } from '@kbn/security-solution-entity-analytics-common';
import { EntityHighlightsAccordion } from './entity_highlights';
import type { EntityType } from '../../../../../common/search_strategy';

import { TestProviders } from '../../../../common/mock';

// Mock the hooks
const mockUseFetchAnonymizationFields = jest.fn();
const mockUseAssistantContext = jest.fn();
const mockUseMaybeAssistantContext = jest.fn();
const mockUseLoadConnectors = jest.fn();
const mockUseSpaceId = jest.fn();
const mockUseStoredAssistantConnectorId = jest.fn();
const mockUseAssistantAvailability = jest.fn();
const mockUseAgentBuilderAvailability = jest.fn();
const mockUseFetchEntityDetailsHighlights = jest.fn();
const mockUseFetchPersistedAiSummary = jest.fn();
const mockUseHasEntityHighlightsLicense = jest.fn();
const mockUseInferenceConnectorAccess = jest.fn();

jest.mock('@kbn/elastic-assistant', () => ({
  useAssistantContext: () => mockUseAssistantContext(),
  useMaybeAssistantContext: () => mockUseMaybeAssistantContext(),
  useFetchAnonymizationFields: () => mockUseFetchAnonymizationFields(),
  AssistantProvider: ({ children }: { children: React.ReactNode }) => (
    <div data-test-subj="assistant-provider">{children}</div>
  ),
  ConnectorSelectorInline: () => <div data-test-subj="connector-selector-inline" />,
}));

jest.mock('@kbn/elastic-assistant/impl/assistant_context', () => ({
  useAssistantContextValue: jest.fn(() => ({
    http: { post: jest.fn() },
    settings: { client: { get: jest.fn() } },
  })),
}));

jest.mock('../../../../assistant/use_assistant_availability', () => ({
  useAssistantAvailability: () => mockUseAssistantAvailability(),
}));

jest.mock('../../../../agent_builder/hooks/use_agent_builder_availability', () => ({
  useAgentBuilderAvailability: () => mockUseAgentBuilderAvailability(),
}));

jest.mock('../../../../onboarding/components/hooks/use_stored_state', () => ({
  useStoredAssistantConnectorId: () => mockUseStoredAssistantConnectorId(),
}));

jest.mock('../../../../common/hooks/use_space_id', () => ({
  useSpaceId: () => mockUseSpaceId(),
}));

jest.mock('../hooks/use_fetch_entity_details_highlights', () => ({
  useFetchEntityDetailsHighlights: (args: unknown) => mockUseFetchEntityDetailsHighlights(args),
}));

jest.mock('../hooks/use_fetch_persisted_ai_summary', () => ({
  useFetchPersistedAiSummary: (args: unknown) => mockUseFetchPersistedAiSummary(args),
}));

jest.mock('../../../../common/hooks/use_has_entity_highlights_license', () => ({
  useHasEntityHighlightsLicense: () => mockUseHasEntityHighlightsLicense(),
}));

jest.mock('../../../hooks/use_inference_connector_access', () => ({
  useInferenceConnectorAccess: (params: unknown) => mockUseInferenceConnectorAccess(params),
}));

jest.mock('@kbn/inference-connectors', () => ({
  useLoadConnectors: () => mockUseLoadConnectors(),
}));

describe('EntityHighlights', () => {
  const defaultProps = {
    entityIdentifier: 'test-user',
    entityType: 'user' as EntityType,
  };

  const mockFetchEntityHighlights = jest.fn();

  const defaultAnonymizationFields = {
    data: {
      data: [
        {
          id: 'test-field',
          field: 'user.name',
          allowed: true,
          anonymized: false,
        },
      ],
    },
    isLoading: false,
  };
  const defaultAssistantContext = {
    http: { post: jest.fn() },
    settings: { client: { get: jest.fn() } },
  };
  const defaultLoadConnectors = {
    data: [
      {
        id: 'connector-1',
        name: 'Test Connector',
        actionTypeId: InferenceConnectorType.OpenAI,
      },
    ],
  };
  const defaultSpaceId = 'default';
  const defaultStoredAssistantConnectorId = ['connector-1', jest.fn()];
  const defaultAssistantAvailability = {
    hasAssistantPrivilege: true,
    hasConnectorsReadPrivilege: true,
    isAssistantVisible: true,
  };
  const defaultAgentBuilderAvailability = {
    hasAgentBuilderPrivilege: true,
  };
  const defaultFetchEntityDetailsHighlights = {
    fetchEntityHighlights: mockFetchEntityHighlights,
    isGeneratingSummary: false,
    result: null,
    error: null,
  };

  const createAssistantResult = (overrides?: {
    title?: string;
    text?: string;
    generatedAt?: number;
    generatedBy?: string;
  }) => ({
    response: {
      highlights: [
        {
          title: overrides?.title ?? 'Key Insights',
          text: overrides?.text ?? 'User has high risk activity',
        },
      ],
      recommended_actions: null,
    },
    replacements: {},
    summaryAsText: '',
    generatedAt: overrides?.generatedAt ?? Date.now(),
    generatedBy: overrides?.generatedBy ?? 'test_user',
  });

  beforeEach(() => {
    jest.clearAllMocks();
    // The staleness callout dismiss state is persisted per-entity/per-space in local storage.
    // Clear it so tests don't leak dismissal state into one another.
    window.localStorage.clear();

    mockUseFetchAnonymizationFields.mockReturnValue(defaultAnonymizationFields);
    mockUseAssistantContext.mockReturnValue(defaultAssistantContext);
    mockUseMaybeAssistantContext.mockReturnValue(defaultAssistantContext);
    mockUseLoadConnectors.mockReturnValue(defaultLoadConnectors);
    mockUseSpaceId.mockReturnValue(defaultSpaceId);
    mockUseStoredAssistantConnectorId.mockReturnValue(defaultStoredAssistantConnectorId);
    mockUseAssistantAvailability.mockReturnValue(defaultAssistantAvailability);
    mockUseAgentBuilderAvailability.mockReturnValue(defaultAgentBuilderAvailability);
    mockUseFetchEntityDetailsHighlights.mockReturnValue(defaultFetchEntityDetailsHighlights);
    mockUseFetchPersistedAiSummary.mockReturnValue({
      summary: null,
      canRead: true,
      isLoading: false,
      isFetching: false,
      refetch: jest.fn(),
    });
    mockUseHasEntityHighlightsLicense.mockReturnValue(true);
    mockUseInferenceConnectorAccess.mockReturnValue({
      canUseSelectedConnector: true,
      isCheckingPrivileges: false,
      missingInferencePrivilege: false,
    });
  });

  it('renders EntityHighlights with title and icon', () => {
    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.getByText('Entity summary')).toBeInTheDocument();
    expect(screen.getByTestId('entity-highlights-accordionHeader')).toBeInTheDocument();
  });

  it('hides the section when user has insufficient license', () => {
    mockUseHasEntityHighlightsLicense.mockReturnValueOnce(false);

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.queryByText('Entity summary')).not.toBeInTheDocument();
  });

  it('hides the section when rendered outside AssistantProvider (no assistant context)', () => {
    mockUseMaybeAssistantContext.mockReturnValueOnce(undefined);

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.queryByText('Entity summary')).not.toBeInTheDocument();
  });

  it('hides the section when user does not have privileges to generate a summary and no summary exists', () => {
    mockUseAssistantAvailability.mockReturnValueOnce({
      hasAssistantPrivilege: false,
      hasConnectorsReadPrivilege: true,
      isAssistantVisible: false,
    });
    mockUseAgentBuilderAvailability.mockReturnValueOnce({
      hasAgentBuilderPrivilege: false,
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.queryByText('Entity summary')).not.toBeInTheDocument();
  });

  it('hides the section when user has no connector read privilege and no persisted summary', () => {
    mockUseAssistantAvailability.mockReturnValueOnce({
      hasAssistantPrivilege: true,
      isAssistantVisible: true,
      hasConnectorsReadPrivilege: false,
    });
    mockUseAgentBuilderAvailability.mockReturnValueOnce({
      hasAgentBuilderPrivilege: true,
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.queryByText('Entity summary')).not.toBeInTheDocument();
  });

  it('shows a read-only persisted summary when the user lacks generation privileges but has read access to the summary', () => {
    mockUseAssistantAvailability.mockReturnValue({
      hasAssistantPrivilege: false,
      hasConnectorsReadPrivilege: false,
      isAssistantVisible: false,
    });
    mockUseAgentBuilderAvailability.mockReturnValue({
      hasAgentBuilderPrivilege: false,
    });

    const mockAssistantResult = createAssistantResult({
      text: 'Persisted summary visible to read-only users',
    });

    mockUseFetchPersistedAiSummary.mockReturnValue({
      summary: {
        highlights: mockAssistantResult.response.highlights,
        recommended_actions: null,
        generated_at: mockAssistantResult.generatedAt,
        generated_by: mockAssistantResult.generatedBy,
      },
      canRead: true,
      isLoading: false,
      isFetching: false,
      refetch: jest.fn(),
    });
    mockUseFetchEntityDetailsHighlights.mockReturnValue({
      ...defaultFetchEntityDetailsHighlights,
      result: mockAssistantResult,
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.getByText('Entity summary')).toBeInTheDocument();
    expect(screen.getByText('Key Insights')).toBeInTheDocument();
    expect(
      screen.getByText('Persisted summary visible to read-only users', { exact: false })
    ).toBeInTheDocument();
    expect(screen.getByText(/Generated by/)).toBeInTheDocument();
    expect(screen.getByText('test_user')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Regenerate summary')).not.toBeInTheDocument();
  });

  it('shows the Generate card when the user can generate but cannot read the metadata index', () => {
    mockUseFetchPersistedAiSummary.mockReturnValue({
      summary: null,
      canRead: false,
      isLoading: false,
      isFetching: false,
      refetch: jest.fn(),
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.getByText('Entity summary')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate' })).toBeInTheDocument();
  });

  it('renders if user has assistant privilege and no agent builder privilege', () => {
    mockUseAssistantAvailability.mockReturnValueOnce({
      hasAssistantPrivilege: true,
      isAssistantVisible: true,
      hasConnectorsReadPrivilege: true,
    });
    mockUseAgentBuilderAvailability.mockReturnValueOnce({
      hasAgentBuilderPrivilege: false,
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.getByText('Entity summary')).toBeInTheDocument();
  });

  it('renders if user has agent builder privilege and no assistant privilege', () => {
    mockUseAssistantAvailability.mockReturnValueOnce({
      hasAssistantPrivilege: false,
      isAssistantVisible: false,
      hasConnectorsReadPrivilege: true,
    });
    mockUseAgentBuilderAvailability.mockReturnValueOnce({
      hasAgentBuilderPrivilege: true,
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.getByText('Entity summary')).toBeInTheDocument();
  });

  it(`shows "Add Connector" button when no assistant result, not loading and no connectors`, () => {
    mockUseLoadConnectors.mockReturnValueOnce({ data: [] });
    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    const addConnectorButton = screen.getByRole('button', { name: 'Add connector' });
    expect(addConnectorButton).toBeInTheDocument();
    expect(addConnectorButton).not.toBeDisabled();
    expect(
      screen.getByText(
        'No AI connector is configured. Please configure an AI connector to generate a summary.'
      )
    ).toBeInTheDocument();
  });

  it('shows Generate button and calls fetchEntityHighlights when clicked', () => {
    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    const generateButton = screen.getByRole('button', { name: 'Generate' });
    expect(generateButton).toBeInTheDocument();
    expect(generateButton).not.toBeDisabled();

    fireEvent.click(generateButton);

    expect(mockFetchEntityHighlights).toHaveBeenCalled();
  });

  it('disables Generate and shows a privilege message for .inference connectors without monitor_inference', () => {
    const inferenceConnectors = [
      {
        id: 'connector-1',
        name: 'Elastic Managed LLM',
        actionTypeId: InferenceConnectorType.Inference,
      },
    ];
    mockUseLoadConnectors.mockReturnValue({ data: inferenceConnectors });
    mockUseInferenceConnectorAccess.mockReturnValue({
      canUseSelectedConnector: false,
      isCheckingPrivileges: false,
      missingInferencePrivilege: true,
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.getByRole('button', { name: 'Generate' })).toBeDisabled();
    expect(document.body).toHaveTextContent(
      'The selected connector Elastic Managed LLM requires the Elasticsearch cluster privilege monitor_inference. Ask an administrator to grant it.'
    );
    expect(document.body).not.toHaveTextContent('switch to a different AI connector');
  });

  it('suggests switching connectors when a non-inference alternative is available', () => {
    const mixedConnectors = [
      {
        id: 'connector-1',
        name: 'Elastic Managed LLM',
        actionTypeId: InferenceConnectorType.Inference,
      },
      {
        id: 'connector-2',
        name: 'OpenAI',
        actionTypeId: InferenceConnectorType.OpenAI,
      },
    ];
    mockUseLoadConnectors.mockReturnValue({ data: mixedConnectors });
    mockUseStoredAssistantConnectorId.mockReturnValue(['connector-1', jest.fn()]);
    mockUseInferenceConnectorAccess.mockReturnValue({
      canUseSelectedConnector: false,
      isCheckingPrivileges: false,
      missingInferencePrivilege: true,
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.getByRole('button', { name: 'Generate' })).toBeDisabled();
    expect(document.body).toHaveTextContent(
      'The selected connector Elastic Managed LLM requires the Elasticsearch cluster privilege monitor_inference. Ask an administrator to grant it, or switch to a different AI connector.'
    );
  });

  it('allows Generate for .inference connectors when monitor_inference is granted', () => {
    const inferenceConnectors = [
      {
        id: 'connector-1',
        name: 'Elastic Managed LLM',
        actionTypeId: InferenceConnectorType.Inference,
      },
    ];
    mockUseLoadConnectors.mockReturnValue({ data: inferenceConnectors });
    mockUseInferenceConnectorAccess.mockReturnValue({
      canUseSelectedConnector: true,
      isCheckingPrivileges: false,
      missingInferencePrivilege: false,
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    const generateButton = screen.getByRole('button', { name: 'Generate' });
    expect(generateButton).not.toBeDisabled();
    fireEvent.click(generateButton);
    expect(mockFetchEntityHighlights).toHaveBeenCalled();
  });

  it('shows generating skeleton when chat is loading and there is no result yet', () => {
    mockUseFetchEntityDetailsHighlights.mockReturnValue({
      ...defaultFetchEntityDetailsHighlights,
      isGeneratingSummary: true,
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.getByText(/Generating AI summary and recommended actions/i)).toBeInTheDocument();
  });

  it('shows loading summary skeleton while the persisted summary is fetched', () => {
    mockUseFetchPersistedAiSummary.mockReturnValue({
      summary: null,
      canRead: true,
      isLoading: true,
      isFetching: true,
      refetch: jest.fn(),
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(
      screen.getByRole('progressbar', { name: /loading entity summary/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument();
  });

  describe('while the entity store record is loading', () => {
    it('skips the persisted-summary fetch and shows the loading skeleton instead of the empty state', () => {
      render(<EntityHighlightsAccordion {...defaultProps} isEntityRecordLoading />, {
        wrapper: TestProviders,
      });

      expect(mockUseFetchPersistedAiSummary).toHaveBeenCalledWith(
        expect.objectContaining({ skip: true })
      );
      expect(
        screen.getByRole('progressbar', { name: /loading entity summary/i })
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('entity-highlights-staleness-callout')).not.toBeInTheDocument();
    });

    it('does not fetch the persisted summary once the record has resolved', () => {
      render(<EntityHighlightsAccordion {...defaultProps} />, { wrapper: TestProviders });

      expect(mockUseFetchPersistedAiSummary).toHaveBeenCalledWith(
        expect.objectContaining({ skip: false })
      );
    });

    it('hides the section for a user who cannot generate until the record has resolved', () => {
      mockUseAssistantAvailability.mockReturnValue({
        ...defaultAssistantAvailability,
        hasAssistantPrivilege: false,
        hasConnectorsReadPrivilege: false,
      });
      mockUseAgentBuilderAvailability.mockReturnValue({
        ...defaultAgentBuilderAvailability,
        hasAgentBuilderPrivilege: false,
      });

      render(<EntityHighlightsAccordion {...defaultProps} isEntityRecordLoading />, {
        wrapper: TestProviders,
      });

      expect(screen.queryByTestId('entity-highlights-accordion')).not.toBeInTheDocument();
    });
  });

  it('keeps content mounted and shows a progress bar while the persisted summary refetches', () => {
    const mockAssistantResult = createAssistantResult({
      text: 'Summary stays visible during background refetch',
    });

    mockUseFetchPersistedAiSummary.mockReturnValue({
      summary: {
        highlights: mockAssistantResult.response.highlights,
        recommended_actions: null,
        generated_at: mockAssistantResult.generatedAt,
        generated_by: mockAssistantResult.generatedBy,
      },
      canRead: true,
      isLoading: false,
      isFetching: true,
      refetch: jest.fn(),
    });
    mockUseFetchEntityDetailsHighlights.mockReturnValue({
      ...defaultFetchEntityDetailsHighlights,
      result: mockAssistantResult,
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.getByText('Key Insights')).toBeInTheDocument();
    expect(screen.getByTestId('entity-highlights-refresh-progress')).toBeInTheDocument();
  });

  it('replaces content with the generating skeleton while regenerating', () => {
    const mockAssistantResult = createAssistantResult({
      text: 'Previous summary is replaced during regeneration',
    });

    mockUseFetchEntityDetailsHighlights.mockReturnValue({
      ...defaultFetchEntityDetailsHighlights,
      result: mockAssistantResult,
      isGeneratingSummary: true,
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.queryByText('Key Insights')).not.toBeInTheDocument();
    expect(screen.getByText(/Generating AI summary and recommended actions/i)).toBeInTheDocument();
    expect(screen.queryByTestId('entity-highlights-refresh-progress')).not.toBeInTheDocument();
  });

  it('keeps content mounted while anonymization fields are refetching', () => {
    const mockAssistantResult = createAssistantResult({
      text: 'Summary should not disappear when anonymization refetches',
    });

    mockUseFetchEntityDetailsHighlights.mockReturnValue({
      ...defaultFetchEntityDetailsHighlights,
      result: mockAssistantResult,
    });
    mockUseFetchAnonymizationFields.mockReturnValue({
      ...defaultAnonymizationFields,
      isLoading: true,
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.getByText('Key Insights')).toBeInTheDocument();
    expect(screen.queryByText(/Generating AI summary/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('progressbar', { name: /loading entity summary/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('entity-highlights-refresh-progress')).not.toBeInTheDocument();
  });

  it('handles missing anonymization fields gracefully', () => {
    mockUseFetchAnonymizationFields.mockReturnValue({
      data: null,
      isLoading: false,
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    // Falls back to an empty anonymization list (`?? []`) and still offers generation.
    expect(screen.getByText('Entity summary')).toBeInTheDocument();
    const generateButton = screen.getByRole('button', { name: 'Generate' });
    expect(generateButton).toBeEnabled();
    fireEvent.click(generateButton);
    expect(mockFetchEntityHighlights).toHaveBeenCalled();
  });

  it('shows AI response when assistant result is available', () => {
    const mockAssistantResult = createAssistantResult({
      text: 'User has high risk activity\n- Multiple failed login attempts',
    });

    mockUseFetchEntityDetailsHighlights.mockReturnValue({
      ...defaultFetchEntityDetailsHighlights,
      result: {
        ...mockAssistantResult,
        replacements: { anonymized_user: 'test-user' },
        summaryAsText: '{"user": "test-user"}',
      },
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.getByText('Key Insights')).toBeInTheDocument();
    expect(screen.getByText('User has high risk activity', { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument();
  });

  it('shows dismissible error banner when error is present', () => {
    mockUseFetchEntityDetailsHighlights.mockReturnValue({
      ...defaultFetchEntityDetailsHighlights,
      error: new Error('LLM failed'),
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.getByText('Error generating summary')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Due to an unexpected issue, LLM could not generate the summary. Please try again.'
      )
    ).toBeInTheDocument();
    expect(screen.getByTestId('entity-highlights-error-banner')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument();
  });

  it('hides error banner after dismiss', () => {
    mockUseFetchEntityDetailsHighlights.mockReturnValue({
      ...defaultFetchEntityDetailsHighlights,
      error: new Error('LLM failed'),
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    const callout = screen.getByTestId('entity-highlights-error-banner');
    expect(callout).toBeInTheDocument();
    fireEvent.click(within(callout).getByLabelText('Dismiss this callout'));

    expect(screen.queryByTestId('entity-highlights-error-banner')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate' })).toBeInTheDocument();
  });

  it('shows error banner when a summary already exists', () => {
    const mockAssistantResult = createAssistantResult({ text: 'Some summary text' });

    mockUseFetchEntityDetailsHighlights.mockReturnValue({
      ...defaultFetchEntityDetailsHighlights,
      result: mockAssistantResult,
      error: new Error('LLM failed'),
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    expect(screen.getByTestId('entity-highlights-error-banner')).toBeInTheDocument();
    expect(screen.getByText('Key Insights')).toBeInTheDocument();
  });

  it('calls fetchEntityHighlights when regenerate button is clicked', () => {
    mockUseFetchEntityDetailsHighlights.mockReturnValue({
      ...defaultFetchEntityDetailsHighlights,
      error: new Error('LLM failed'),
    });

    render(<EntityHighlightsAccordion {...defaultProps} />, {
      wrapper: TestProviders,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));

    expect(mockFetchEntityHighlights).toHaveBeenCalled();
  });

  describe('staleness callout dismiss (per-entity/per-space local storage)', () => {
    // Persisted summary whose captured risk snapshot (70) differs from the entity's current
    // normalized risk (90 below), so the summary is considered stale and the callout renders.
    const stalePersistedSummary = {
      summary: {
        highlights: [{ title: 'Key Insights', text: 'User has high risk activity' }],
        recommended_actions: null,
        generated_at: Date.now(),
        generated_by: 'test_user',
        staleness: {
          enabled_signals: ['risk_score'],
          snapshot: { risk_score: 70 },
        },
      },
      canRead: true,
      isLoading: false,
      isFetching: false,
      refetch: jest.fn(),
    };

    // Current entity signals — normalized risk score of 90 drifts from the snapshot's 70.
    const staleEntityRecord = {
      entity: { risk: { calculated_score_norm: 90 } },
    } as unknown as Entity;

    // The key mirrors the one built in entity_highlights.tsx:
    // `securitySolution.entitySummary.staleness.dismissed.${space}.${entityType}.${entityId}`
    const dismissKey = 'securitySolution.entitySummary.staleness.dismissed.default.user.test-user';

    const renderStale = () => {
      mockUseFetchPersistedAiSummary.mockReturnValue(stalePersistedSummary);
      mockUseFetchEntityDetailsHighlights.mockReturnValue({
        ...defaultFetchEntityDetailsHighlights,
        result: createAssistantResult(),
      });

      return render(
        <EntityHighlightsAccordion {...defaultProps} entityRecord={staleEntityRecord} />,
        { wrapper: TestProviders }
      );
    };

    it('shows the staleness callout when the persisted snapshot drifts from the current risk', () => {
      renderStale();

      expect(screen.getByTestId('entity-highlights-staleness-callout')).toBeInTheDocument();
    });

    it('hides the callout and persists the dismissal at the current score when dismissed', () => {
      renderStale();

      const callout = screen.getByTestId('entity-highlights-staleness-callout');
      fireEvent.click(within(callout).getByLabelText('Dismiss this callout'));

      expect(screen.queryByTestId('entity-highlights-staleness-callout')).not.toBeInTheDocument();
      // The dismissed score (current normalized risk) is stored so the same drift stays dismissed.
      expect(window.localStorage.getItem(dismissKey)).toBe('90');
    });

    it('keeps the callout hidden when local storage already records a dismissal at the current score', () => {
      window.localStorage.setItem(dismissKey, '90');

      renderStale();

      expect(screen.queryByTestId('entity-highlights-staleness-callout')).not.toBeInTheDocument();
    });

    it('re-shows the callout when the risk score changed since the previous dismissal', () => {
      // Dismissed at 55 previously, but the current score is 90 → the dismissal no longer applies.
      window.localStorage.setItem(dismissKey, '55');

      renderStale();

      expect(screen.getByTestId('entity-highlights-staleness-callout')).toBeInTheDocument();
    });

    it('scopes the dismissal to the current space', () => {
      // A dismissal recorded under a different space must not suppress the callout here.
      window.localStorage.setItem(
        'securitySolution.entitySummary.staleness.dismissed.other-space.user.test-user',
        '90'
      );

      renderStale();

      expect(screen.getByTestId('entity-highlights-staleness-callout')).toBeInTheDocument();
    });

    it('scopes the dismissal to the current entity', () => {
      // A dismissal recorded for a different entity must not suppress the callout here.
      window.localStorage.setItem(
        'securitySolution.entitySummary.staleness.dismissed.default.user.other-user',
        '90'
      );

      renderStale();

      expect(screen.getByTestId('entity-highlights-staleness-callout')).toBeInTheDocument();
    });

    it('clears the persisted dismissal when the summary is regenerated', () => {
      // Regression guard for: dismiss at score Y → regenerate at Z → score later returns to Y.
      // The old dismissal was tied to the previous summary, so regenerating must clear it,
      // otherwise a genuine future drift back to Y would be wrongly treated as still-dismissed.
      renderStale();

      const callout = screen.getByTestId('entity-highlights-staleness-callout');
      fireEvent.click(within(callout).getByLabelText('Dismiss this callout'));
      expect(window.localStorage.getItem(dismissKey)).toBe('90');

      // Regenerate via the summary's refresh control (also wired to onGenerateSummary).
      fireEvent.click(screen.getByLabelText('Regenerate summary'));

      expect(mockFetchEntityHighlights).toHaveBeenCalled();
      expect(window.localStorage.getItem(dismissKey)).toBeNull();
    });

    describe('resolved mode', () => {
      // Resolution-group risk matches the persisted snapshot (70) while the individual risk (90)
      // drifts — only single mode should report staleness.
      const groupEntityRecord = {
        entity: {
          risk: { calculated_score_norm: 90 },
          relationships: { resolution: { risk: { calculated_score_norm: 70 } } },
        },
      } as unknown as Entity;
      const resolvedDismissKey = `${dismissKey}.resolved`;

      const renderResolved = (entityRecord: Entity = groupEntityRecord) => {
        mockUseFetchPersistedAiSummary.mockReturnValue(stalePersistedSummary);
        mockUseFetchEntityDetailsHighlights.mockReturnValue({
          ...defaultFetchEntityDetailsHighlights,
          result: createAssistantResult(),
        });

        return render(
          <EntityHighlightsAccordion
            {...defaultProps}
            entityRecord={entityRecord}
            mode="resolved"
          />,
          { wrapper: TestProviders }
        );
      };

      it('defaults to single mode for the persisted-summary and generation hooks', () => {
        renderStale();

        expect(mockUseFetchPersistedAiSummary).toHaveBeenCalledWith(
          expect.objectContaining({ entityIdentifier: 'test-user', mode: 'single' })
        );
        expect(mockUseFetchEntityDetailsHighlights).toHaveBeenCalledWith(
          expect.objectContaining({ entityIdentifier: 'test-user', mode: 'single' })
        );
      });

      it('forwards resolved mode to the persisted-summary and generation hooks', () => {
        renderResolved();

        expect(mockUseFetchPersistedAiSummary).toHaveBeenCalledWith(
          expect.objectContaining({ entityIdentifier: 'test-user', mode: 'resolved' })
        );
        expect(mockUseFetchEntityDetailsHighlights).toHaveBeenCalledWith(
          expect.objectContaining({
            entityIdentifier: 'test-user',
            mode: 'resolved',
            entitySnapshot: { riskScoreNorm: 70 },
          })
        );
      });

      it('checks staleness against the resolution-group risk score', () => {
        renderResolved();

        expect(screen.queryByTestId('entity-highlights-staleness-callout')).not.toBeInTheDocument();
      });

      it('records staleness dismissals under a resolved-mode key', () => {
        const driftedGroupRecord = {
          entity: {
            risk: { calculated_score_norm: 70 },
            relationships: { resolution: { risk: { calculated_score_norm: 90 } } },
          },
        } as unknown as Entity;
        renderResolved(driftedGroupRecord);

        const callout = screen.getByTestId('entity-highlights-staleness-callout');
        fireEvent.click(within(callout).getByLabelText('Dismiss this callout'));

        expect(window.localStorage.getItem(resolvedDismissKey)).toBe('90');
        expect(window.localStorage.getItem(dismissKey)).toBeNull();
      });
    });
  });
});

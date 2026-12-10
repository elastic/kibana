/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { OnboardingSuggestionsExecution } from '@kbn/nightshift-investigations-plugin/common';
import { useIsAssigningAgentConnectors } from '../../../data/sandbox_connectors/use_agent_connectors';
import { useConnectorsByType } from '../../../data/sandbox_connectors/use_connectors_by_type';
import { useSessionScanIds } from '../../../components/entities/sandbox_connector/use_scan_feed';
import { useOnboarding } from './use_onboarding';
import { NightshiftOnboarding } from './onboarding';

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  useCurrentEuiBreakpoint: () => 'xl',
}));

const mockStartSuggestions = jest.fn();
const mockRefetchOnboarding = jest.fn();
const mockAddError = jest.fn();
let mockIsSetUp = true;

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      http: { basePath: { get: () => '/s/onboarding-test' } },
      nightshiftInvestigations: { investigationsClient: { fetch: mockStartSuggestions } },
      notifications: { toasts: { addError: mockAddError } },
    },
  }),
}));
jest.mock('../../../components/ui/flyout_share_url_button', () => ({
  useFlyoutShareUrlCustomAction: () => ({}),
}));
jest.mock('./use_onboarding', () => ({
  ...jest.requireActual('./use_onboarding'),
  useOnboarding: jest.fn(),
}));
jest.mock('../../../data/service_accounts/use_investigator_service_account', () => ({
  useInvestigatorServiceAccount: () => ({ data: {} }),
  isNightshiftSetUp: () => mockIsSetUp,
}));
jest.mock('../../../components/entities/sandbox_connector/use_scan_feed', () => ({
  useSessionScanIds: jest.fn(() => []),
}));
const mockStartDataScan = jest.fn();
jest.mock('../../../data/source_scan/use_start_data_scan', () => ({
  useStartDataScan: () => ({ startDataScan: mockStartDataScan, isLoading: false }),
}));
jest.mock('../../../data/sandbox_connectors/use_connectors_by_type', () => ({
  useConnectorsByType: jest.fn(),
}));
jest.mock('../../../data/sandbox_connectors/use_agent_connectors', () => ({
  useIsAssigningAgentConnectors: jest.fn(),
}));
jest.mock('../header', () => ({ NightshiftHeader: () => null }));
jest.mock('./intro_banner_video', () => ({ IntroBannerVideo: () => null }));
jest.mock('./nightshift_setup_prompt', () => ({ NightshiftSetupPrompt: () => null }));
jest.mock('./add_data_step', () => ({
  ...jest.requireActual('./add_data_step'),
  OnboardingAddDataStep: () => <div data-test-subj="addDataStepStub" />,
}));
jest.mock('./connect_sources_step', () => ({
  ...jest.requireActual('./connect_sources_step'),
  OnboardingConnectSourcesStep: () => <div data-test-subj="connectSourcesStepStub" />,
}));
jest.mock('./first_investigation_step', () => ({
  OnboardingFirstInvestigationStep: ({
    onInvestigationStarted,
  }: {
    onInvestigationStarted: (id: string) => void;
  }) => (
    <button
      type="button"
      data-test-subj="firstInvestigationStepStub"
      onClick={() => onInvestigationStarted('inv-1')}
    />
  ),
}));

const STEP_IDS = ['enable', 'addData', 'connectSources', 'investigate'];

/** Per sandbox-capable type: the connectors the agent has, and ones that only exist in the space. */
const mockConnectors = (
  assignedByType: Record<string, number>,
  unassignedByType: Record<string, number> = {}
) =>
  (useConnectorsByType as jest.Mock).mockReturnValue({
    groups: Object.keys({ ...unassignedByType, ...assignedByType }).map((id) => {
      const assigned = assignedByType[id] ?? 0;
      const total = assigned + (unassignedByType[id] ?? 0);
      return {
        actionType: { id },
        connectors: Array.from({ length: total }, (_, i) => ({ id: `${id}-${i}` })),
        assignedCount: assigned,
      };
    }),
    isLoading: false,
    error: null,
  });

const existingExecution: OnboardingSuggestionsExecution = {
  execution_id: 'exec-1',
  status: 'succeeded',
};

const mockOnboarding = (execution?: OnboardingSuggestionsExecution) =>
  (useOnboarding as jest.Mock).mockReturnValue({
    data: { agent_installed: true, execution },
    isInitialLoading: false,
    refetch: mockRefetchOnboarding,
  });

const mockFinish = jest.fn();

const renderOnboarding = () => {
  const queryClient = new QueryClient({ logger: { ...console, error: jest.fn() } });
  const view = () => (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <MemoryRouter>
          <NightshiftOnboarding onFinish={mockFinish} />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
  const { rerender, ...result } = render(view());
  return { ...result, rerender: () => rerender(view()) };
};

const currentStep = () =>
  STEP_IDS.find(
    (id) =>
      screen.getByTestId(`nightshiftOnboardingStep-${id}`).getAttribute('aria-current') === 'step'
  );
const linkedSteps = () =>
  STEP_IDS.filter((id) => screen.queryByTestId(`nightshiftOnboardingStepLink-${id}`));
const stepsCard = () => screen.getByTestId('nightshiftOnboardingSteps');
/** A step shows a check icon instead of its number once its goal is met. */
const isChecked = (id: string) =>
  screen
    .getByTestId(`nightshiftOnboardingStep-${id}`)
    .querySelector('[data-euiicon-type="check"]') != null;

describe('NightshiftOnboarding', () => {
  beforeEach(() => {
    mockStartDataScan.mockReset();
    window.localStorage.clear();
    mockOnboarding();
    mockStartSuggestions.mockReset().mockResolvedValue({ execution_id: 'exec-2' });
    mockRefetchOnboarding.mockReset().mockResolvedValue({
      data: { agent_installed: true, execution: { ...existingExecution, needs_refresh: false } },
    });
    mockAddError.mockClear();
    mockFinish.mockClear();
    jest.mocked(useIsAssigningAgentConnectors).mockReturnValue(false);
    mockIsSetUp = true;
    jest.mocked(useSessionScanIds).mockReturnValue([]);
  });

  describe('intro video card', () => {
    const hasBanner = () => screen.queryByTestId('nightshiftOnboardingIntroBanner') != null;

    // Shown on Enable and Add data only; never once Add data is done.
    it.each([
      [
        'enable',
        true,
        () => {
          mockIsSetUp = false;
          mockConnectors({});
          mockOnboarding();
          return renderOnboarding();
        },
      ],
      [
        'addData',
        true,
        () => {
          mockConnectors({ '.new_relic': 0 });
          mockOnboarding();
          return renderOnboarding();
        },
      ],
      [
        'connectSources',
        false,
        () => {
          mockConnectors({ '.new_relic': 1 });
          mockOnboarding();
          renderOnboarding();
          fireEvent.click(screen.getByTestId('nightshiftOnboardingAddDataProceedButton'));
        },
      ],
      [
        'investigate',
        false,
        () => {
          mockConnectors({ '.new_relic': 1 });
          mockOnboarding(existingExecution);
          return renderOnboarding();
        },
      ],
    ])('%s step: video shown is %s', (step, shown, setup) => {
      setup();
      expect(currentStep()).toBe(step);
      expect(hasBanner()).toBe(shown);
    });

    it('does not come back on a detour to Add data after it was completed', () => {
      mockConnectors({ '.new_relic': 1 });
      mockOnboarding(existingExecution);
      renderOnboarding();
      fireEvent.click(screen.getByTestId('nightshiftOnboardingStepLink-addData'));
      expect(currentStep()).toBe('addData');
      expect(hasBanner()).toBe(false);
    });

    it('does not come back on a detour to Connect other sources via the checklist', () => {
      mockConnectors({ '.new_relic': 1 });
      mockOnboarding(existingExecution);
      renderOnboarding();
      fireEvent.click(screen.getByTestId('nightshiftOnboardingStepLink-connectSources'));
      expect(currentStep()).toBe('connectSources');
      expect(hasBanner()).toBe(false);
    });
  });

  it('starts the data scan once when Add data moves on to Connect sources', () => {
    mockConnectors({ '.new_relic': 1 });
    renderOnboarding();
    fireEvent.click(screen.getByTestId('nightshiftOnboardingAddDataProceedButton'));

    expect(mockStartDataScan).toHaveBeenCalledTimes(1);
    expect(currentStep()).toBe('connectSources');
  });

  it('still moves on to Connect sources when starting the data scan throws', () => {
    mockConnectors({ '.new_relic': 1 });
    mockStartDataScan.mockImplementation(() => {
      throw new Error('boom');
    });
    renderOnboarding();
    fireEvent.click(screen.getByTestId('nightshiftOnboardingAddDataProceedButton'));

    expect(mockStartDataScan).toHaveBeenCalledTimes(1);
    expect(currentStep()).toBe('connectSources');
  });

  it('drops the Connect other sources title above the live map once a scan runs', () => {
    mockConnectors({ '.new_relic': 1 });
    jest.mocked(useSessionScanIds).mockReturnValue(['scan-1']);
    renderOnboarding();
    fireEvent.click(screen.getByTestId('nightshiftOnboardingAddDataProceedButton'));

    expect(currentStep()).toBe('connectSources');
    expect(screen.queryByTestId('nightshiftOnboardingStepTitle')).not.toBeInTheDocument();
    expect(screen.getByTestId('connectSourcesStepStub')).toBeInTheDocument();
  });

  it('keeps the intro banner dismissed on reload', () => {
    mockConnectors({ '.new_relic': 1 });
    const { unmount } = renderOnboarding();

    fireEvent.click(screen.getByTestId('nightshiftOnboardingIntroBannerDismiss'));
    expect(screen.queryByTestId('nightshiftOnboardingIntroBanner')).not.toBeInTheDocument();

    unmount();
    renderOnboarding();
    expect(screen.queryByTestId('nightshiftOnboardingIntroBanner')).not.toBeInTheDocument();
  });

  describe('Add data step', () => {
    it('is titled Add data and has no Proceed until a telemetry source is connected', () => {
      mockConnectors({ '.elasticsearch': 0, '.new_relic': 0 });

      renderOnboarding();

      expect(currentStep()).toBe('addData');
      expect(screen.getByTestId('nightshiftOnboardingStepTitle')).toHaveTextContent('Add data');
      expect(screen.getByTestId('addDataStepStub')).toBeInTheDocument();
      expect(
        screen.queryByTestId('nightshiftOnboardingAddDataProceedButton')
      ).not.toBeInTheDocument();
      expect(linkedSteps()).toEqual([]);
    });

    it('ignores connectors that belong to the Connect other sources page', () => {
      mockConnectors({ '.elasticsearch': 0, '.http': 2, '.github': 1 });

      renderOnboarding();

      expect(
        screen.queryByTestId('nightshiftOnboardingAddDataProceedButton')
      ).not.toBeInTheDocument();
    });

    it('does not count a preconfigured connector the agent has not been given', () => {
      mockConnectors({ '.elasticsearch': 0 }, { '.elasticsearch': 1 });

      renderOnboarding();

      expect(
        screen.queryByTestId('nightshiftOnboardingAddDataProceedButton')
      ).not.toBeInTheDocument();
    });

    it('checks Add data once a telemetry connector exists, before Proceed', () => {
      mockConnectors({ '.elasticsearch': 0, '.new_relic': 1 });

      renderOnboarding();

      expect(currentStep()).toBe('addData');
      expect(isChecked('addData')).toBe(true);
    });

    it('does not check Add data without a telemetry connector', () => {
      mockConnectors({ '.elasticsearch': 0, '.new_relic': 0 });

      renderOnboarding();

      expect(isChecked('addData')).toBe(false);
    });

    it('proceeds to Connect other sources once a telemetry connector exists', () => {
      mockConnectors({ '.elasticsearch': 0, '.new_relic': 1, '.http': 2 });

      renderOnboarding();
      fireEvent.click(screen.getByTestId('nightshiftOnboardingAddDataProceedButton'));

      expect(currentStep()).toBe('connectSources');
      expect(screen.getByTestId('nightshiftOnboardingStepTitle')).toHaveTextContent(
        'Connect other sources'
      );
      expect(screen.getByTestId('connectSourcesStepStub')).toBeInTheDocument();
      expect(screen.queryByTestId('addDataStepStub')).not.toBeInTheDocument();
    });
  });

  describe('Connect other sources step', () => {
    const goToSources = () => {
      renderOnboarding();
      fireEvent.click(screen.getByTestId('nightshiftOnboardingAddDataProceedButton'));
    };

    it('is optional while current and skippable while nothing is connected there', () => {
      mockConnectors({ '.new_relic': 1, '.http': 2, '.github': 0 }, { '.github': 1 });

      goToSources();

      expect(stepsCard()).toHaveTextContent('Optional');
      expect(isChecked('connectSources')).toBe(false);
      expect(
        screen.getByTestId('nightshiftOnboardingConnectSourcesProceedButton')
      ).toHaveTextContent('Skip this step');
    });

    it('proceeds once an additional source is connected', () => {
      mockConnectors({ '.new_relic': 1, '.github': 1 });

      goToSources();

      expect(isChecked('connectSources')).toBe(true);

      expect(
        screen.getByTestId('nightshiftOnboardingConnectSourcesProceedButton')
      ).toHaveTextContent('Proceed');
    });

    it('starts looking for first investigations when the step is skipped', async () => {
      mockConnectors({ '.new_relic': 1, '.github': 0 });

      goToSources();
      fireEvent.click(screen.getByTestId('nightshiftOnboardingConnectSourcesProceedButton'));

      await waitFor(() => expect(mockStartSuggestions).toHaveBeenCalledTimes(1));
    });

    it('links back to Add data instead of offering a Back button', () => {
      mockConnectors({ '.new_relic': 1, '.github': 0 });

      goToSources();

      expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
      expect(linkedSteps()).toEqual(['addData']);
      fireEvent.click(screen.getByTestId('nightshiftOnboardingStepLink-addData'));
      expect(currentStep()).toBe('addData');
      expect(stepsCard()).not.toHaveTextContent('Optional');
    });

    it('links forward again from Add data before any run, since Proceed is available', () => {
      mockConnectors({ '.new_relic': 1, '.github': 0 });

      goToSources();
      fireEvent.click(screen.getByTestId('nightshiftOnboardingStepLink-addData'));

      expect(linkedSteps()).toEqual(['connectSources']);
      fireEvent.click(screen.getByTestId('nightshiftOnboardingStepLink-connectSources'));
      expect(currentStep()).toBe('connectSources');
      expect(mockStartSuggestions).not.toHaveBeenCalled();
    });
  });

  describe('while suggestions are shown, before any investigation', () => {
    beforeEach(() => {
      mockOnboarding(existingExecution);
      mockConnectors({ '.new_relic': 1, '.github': 0 });
    });

    it('has no step after Try first investigation', () => {
      renderOnboarding();

      expect(currentStep()).toBe('investigate');
      expect(linkedSteps()).toEqual(['addData', 'connectSources']);
    });

    it('returns to the existing suggestions from a detour when assignments are unchanged', async () => {
      renderOnboarding();

      fireEvent.click(screen.getByTestId('nightshiftOnboardingStepLink-connectSources'));
      expect(currentStep()).toBe('connectSources');
      expect(linkedSteps()).toEqual(['addData', 'investigate']);

      fireEvent.click(screen.getByTestId('nightshiftOnboardingStepLink-addData'));
      expect(currentStep()).toBe('addData');
      expect(linkedSteps()).toEqual(['connectSources', 'investigate']);

      fireEvent.click(screen.getByTestId('nightshiftOnboardingStepLink-investigate'));
      await waitFor(() => expect(currentStep()).toBe('investigate'));
      expect(mockStartSuggestions).not.toHaveBeenCalled();
    });

    it.each([
      ['connectSources', 'nightshiftOnboardingConnectSourcesProceedButton'],
      ['addData', 'nightshiftOnboardingStepLink-investigate'],
    ])('refreshes stale suggestions when returning from %s', async (sourceStep, returnAction) => {
      mockRefetchOnboarding.mockResolvedValue({
        data: { agent_installed: true, execution: { ...existingExecution, needs_refresh: true } },
      });
      const { rerender } = renderOnboarding();
      fireEvent.click(screen.getByTestId(`nightshiftOnboardingStepLink-${sourceStep}`));

      fireEvent.click(screen.getByTestId(returnAction));

      await waitFor(() => expect(mockStartSuggestions).toHaveBeenCalledTimes(1));
      mockOnboarding({ execution_id: 'exec-2', status: 'running' });
      rerender();
      expect(currentStep()).toBe('investigate');
      expect(stepsCard()).toHaveTextContent('Analyzing your data');
    });

    it('blocks both return actions until a connector assignment has settled', () => {
      jest.mocked(useIsAssigningAgentConnectors).mockReturnValue(true);
      const { rerender } = renderOnboarding();
      fireEvent.click(screen.getByTestId('nightshiftOnboardingStepLink-connectSources'));
      const proceed = screen.getByTestId('nightshiftOnboardingConnectSourcesProceedButton');
      const shortcut = screen.getByTestId('nightshiftOnboardingStepLink-investigate');

      expect(proceed).toBeDisabled();
      expect(shortcut).toBeDisabled();

      jest.mocked(useIsAssigningAgentConnectors).mockReturnValue(false);
      rerender();
      expect(proceed).toBeEnabled();
      expect(shortcut).toBeEnabled();
    });

    it('keeps the source step available to retry after a refresh check fails', async () => {
      const error = new Error('Could not check onboarding');
      mockRefetchOnboarding.mockRejectedValueOnce(error);
      renderOnboarding();
      fireEvent.click(screen.getByTestId('nightshiftOnboardingStepLink-connectSources'));
      const proceed = screen.getByTestId('nightshiftOnboardingConnectSourcesProceedButton');

      fireEvent.click(proceed);

      await waitFor(() => expect(mockAddError).toHaveBeenCalledWith(error, expect.any(Object)));
      expect(currentStep()).toBe('connectSources');
      await waitFor(() => expect(proceed).toBeEnabled());
      fireEvent.click(proceed);
      await waitFor(() => expect(currentStep()).toBe('investigate'));
      expect(mockStartSuggestions).not.toHaveBeenCalled();
    });
  });

  describe('finishing onboarding', () => {
    beforeEach(() => {
      mockOnboarding(existingExecution);
      mockConnectors({ '.new_relic': 1, '.github': 0 });
    });

    it('finishes once an investigation is started', () => {
      renderOnboarding();

      fireEvent.click(screen.getByTestId('firstInvestigationStepStub'));

      expect(mockFinish).toHaveBeenCalledTimes(1);
    });

    it('finishes when the step is skipped', () => {
      renderOnboarding();

      fireEvent.click(screen.getByTestId('nightshiftOnboardingFinishButton'));

      expect(mockFinish).toHaveBeenCalledTimes(1);
    });
  });
});

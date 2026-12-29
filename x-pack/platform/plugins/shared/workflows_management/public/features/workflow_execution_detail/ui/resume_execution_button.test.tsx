/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { useWorkflowsCapabilities } from '@kbn/workflows-ui';
import { createMockWorkflowsCapabilities } from '@kbn/workflows-ui/mocks';
import { ResumeExecutionButton } from './resume_execution_button';
import { createTestQueryClient, TestWrapper } from '../../../shared/test_utils';
import type { ContextOverrideData } from '../../../shared/utils/build_step_context_override/build_step_context_override';

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: jest.fn(),
}));

// `useWorkflowUrlState` reads the experimental-features setting through the Kibana context.
jest.mock('../../../hooks/use_workflows_experimental_ui_setting', () => ({
  useWorkflowsExperimentalUiSetting: () => false,
}));

jest.mock('@kbn/workflows/spec/lib/build_fields_zod_validator', () => ({
  convertJsonSchemaToZod: jest.fn(),
}));

const { convertJsonSchemaToZod } = jest.requireMock(
  '@kbn/workflows/spec/lib/build_fields_zod_validator'
);

// Capture callbacks and props exposed by ResumeExecutionModal so tests can inspect them.
let capturedOnSubmit:
  | ((params: { stepInputs: Record<string, unknown> }) => Promise<void>)
  | undefined;
let capturedContextOverride: ContextOverrideData | undefined;
let capturedForm: unknown;

jest.mock('@kbn/workflows-ui', () => ({
  ...jest.requireActual('@kbn/workflows-ui'),
  useWorkflowsCapabilities: jest.fn(),
  generateSampleFromJsonSchema: jest.fn(),
  ResumeExecutionModal: ({
    onSubmit,
    onClose,
    resumeMessage,
    initialcontextOverride,
    form,
  }: {
    onSubmit?: (params: { stepInputs: Record<string, unknown> }) => Promise<void>;
    onClose: () => void;
    resumeMessage?: string;
    initialcontextOverride?: ContextOverrideData;
    form?: unknown;
  }) => {
    capturedOnSubmit = onSubmit;
    capturedContextOverride = initialcontextOverride;
    capturedForm = form;
    return (
      <div data-test-subj="resume-execution-modal">
        <span data-test-subj="modal-resume-message">{resumeMessage ?? ''}</span>
        <button type="button" data-test-subj="modal-close" onClick={onClose}>
          {'Close'}
        </button>
      </div>
    );
  },
}));

const { useKibana } = jest.requireMock('@kbn/kibana-react-plugin/public');

describe('ResumeExecutionButton', () => {
  const mockHttpPost = jest.fn();
  const mockAddSuccess = jest.fn();
  const mockAddError = jest.fn();
  const queryClient = createTestQueryClient();

  const defaultProps = {
    executionId: 'exec-123',
    waitingStepExecutionId: 'wait-step-exec-1',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    capturedOnSubmit = undefined;
    capturedContextOverride = undefined;
    capturedForm = undefined;
    // Default: schema conversion succeeds and returns a minimal Zod-like object.
    convertJsonSchemaToZod.mockReturnValue({ safeParse: jest.fn(() => ({ success: true })) });
    mockHttpPost.mockResolvedValue({});
    useKibana.mockReturnValue({
      services: {
        http: { post: mockHttpPost },
        notifications: {
          toasts: { addSuccess: mockAddSuccess, addError: mockAddError },
        },
      },
    });
    jest.mocked(useWorkflowsCapabilities).mockReturnValue(createMockWorkflowsCapabilities());
  });

  const renderComponent = (props = {}) =>
    render(
      <TestWrapper queryClient={queryClient}>
        <ResumeExecutionButton {...defaultProps} {...props} />
      </TestWrapper>
    );

  describe('callout', () => {
    it('renders the warning callout', () => {
      renderComponent();
      expect(screen.getByTestId('waitForInputCallout')).toBeInTheDocument();
    });

    it('renders the "Provide action" button without a callout in button appearance', () => {
      renderComponent({ appearance: 'button' });
      expect(screen.queryByTestId('waitForInputCallout')).not.toBeInTheDocument();
      expect(screen.getByTestId('provideActionButton')).toBeInTheDocument();
    });

    it('renders the "Provide action" button', () => {
      renderComponent();
      expect(screen.getByTestId('provideActionButton')).toBeInTheDocument();
    });

    it('disables the button when user lacks executeWorkflow capability', () => {
      jest.mocked(useWorkflowsCapabilities).mockReturnValue({
        ...createMockWorkflowsCapabilities(),
        canExecuteWorkflow: false,
      });
      renderComponent();
      expect(screen.getByTestId('provideActionButton')).toBeDisabled();
    });

    it('enables the button when user has executeWorkflow capability', () => {
      renderComponent();
      expect(screen.getByTestId('provideActionButton')).not.toBeDisabled();
    });
  });

  describe('modal', () => {
    it('modal is closed by default', () => {
      renderComponent();
      expect(screen.queryByTestId('resume-execution-modal')).not.toBeInTheDocument();
    });

    it('opens modal on "Provide action" click', () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('provideActionButton'));
      expect(screen.getByTestId('resume-execution-modal')).toBeInTheDocument();
    });

    it('opens modal immediately when autoOpen=true', () => {
      renderComponent({ autoOpen: true });
      expect(screen.getByTestId('resume-execution-modal')).toBeInTheDocument();
    });

    it('closes modal when onClose is called', () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('provideActionButton'));
      expect(screen.getByTestId('resume-execution-modal')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('modal-close'));
      expect(screen.queryByTestId('resume-execution-modal')).not.toBeInTheDocument();
    });

    it('passes resumeMessage to modal', () => {
      renderComponent({ resumeMessage: 'Please approve this action' });
      fireEvent.click(screen.getByTestId('provideActionButton'));
      expect(screen.getByTestId('modal-resume-message')).toHaveTextContent(
        'Please approve this action'
      );
    });

    describe('whether the questions are answered in a form', () => {
      const open = (resumeSchema?: Record<string, unknown>) => {
        renderComponent({ resumeSchema });
        fireEvent.click(screen.getByTestId('provideActionButton'));
      };

      it('offers a form for a schema that lists questions', () => {
        open({ type: 'object', properties: { note: { type: 'string' } } });

        expect(capturedForm).toBeDefined();
      });

      it('keeps a root map schema in the JSON editor, since the form draws no field for it', () => {
        open({ type: 'object', additionalProperties: { type: 'string' }, required: ['hostname'] });

        expect(capturedForm).toBeUndefined();
        expect(capturedContextOverride).toBeDefined();
      });

      it('has no form when the step defines no schema', () => {
        open(undefined);

        expect(capturedForm).toBeUndefined();
      });
    });

    it('renders without crashing and passes no contextOverride when schema conversion throws', () => {
      convertJsonSchemaToZod.mockImplementationOnce(() => {
        throw new Error('Unsupported $ref in JSON Schema');
      });
      // The component must not throw even when the schema is malformed.
      expect(() =>
        renderComponent({ resumeSchema: { $ref: '#/definitions/Unsupported' } })
      ).not.toThrow();
      fireEvent.click(screen.getByTestId('provideActionButton'));
      expect(screen.getByTestId('resume-execution-modal')).toBeInTheDocument();
      // Modal receives no context override — falls back to free-form JSON editor.
      expect(capturedContextOverride).toBeUndefined();
    });
  });

  describe('submit', () => {
    it('calls POST /api/workflows/executions/{id}/resume with the submitted input', async () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('provideActionButton'));
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      act(() => {
        capturedOnSubmit!({ stepInputs: { approved: true } });
      });
      await waitFor(() => {
        expect(mockHttpPost).toHaveBeenCalledWith('/api/workflows/executions/exec-123/resume', {
          body: JSON.stringify({
            input: { approved: true },
            stepExecutionId: 'wait-step-exec-1',
          }),
          version: '2023-10-31',
        });
      });
    });

    it('shows success toast and closes modal on successful submit', async () => {
      renderComponent();
      fireEvent.click(screen.getByTestId('provideActionButton'));
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      await act(async () => {
        await capturedOnSubmit?.({ stepInputs: {} });
      });
      expect(mockAddSuccess).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('resume-execution-modal')).not.toBeInTheDocument();
    });

    it('shows error toast and keeps modal open on failed submit', async () => {
      const apiError = new Error('Network error');
      mockHttpPost.mockRejectedValueOnce(apiError);
      renderComponent();
      fireEvent.click(screen.getByTestId('provideActionButton'));
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      act(() => {
        capturedOnSubmit!({ stepInputs: {} });
      });
      await waitFor(() => {
        expect(mockAddError).toHaveBeenCalledWith(
          apiError,
          expect.objectContaining({ title: expect.any(String) })
        );
        expect(screen.getByTestId('resume-execution-modal')).toBeInTheDocument();
      });
    });

    it('disables the button and shows loading while the request is in-flight', async () => {
      let resolvePost!: () => void;
      mockHttpPost.mockImplementationOnce(
        () => new Promise<void>((resolve) => (resolvePost = resolve))
      );

      renderComponent();
      fireEvent.click(screen.getByTestId('provideActionButton'));
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      act(() => {
        capturedOnSubmit!({ stepInputs: {} });
      });

      // Button should be disabled + loading while the POST is in flight
      await waitFor(() => {
        expect(screen.getByTestId('provideActionButton')).toBeDisabled();
      });

      // Resolve the POST — button stays disabled (isSubmitted) but stops loading
      resolvePost();
      await waitFor(() => {
        expect(screen.getByTestId('provideActionButton')).toBeDisabled();
      });
    });

    it('does not disable the button when submit fails', async () => {
      mockHttpPost.mockRejectedValueOnce(new Error('fail'));
      renderComponent();
      fireEvent.click(screen.getByTestId('provideActionButton'));
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      act(() => {
        capturedOnSubmit!({ stepInputs: {} });
      });
      await waitFor(() => {
        expect(mockAddError).toHaveBeenCalledTimes(1);
        // Button must remain enabled so the user can retry
        expect(screen.getByTestId('provideActionButton')).not.toBeDisabled();
      });
    });

    it('re-enables the button when waitingStepExecutionId changes after a successful submit', async () => {
      const { rerender } = render(
        <TestWrapper queryClient={queryClient}>
          <ResumeExecutionButton {...defaultProps} waitingStepExecutionId="wait-step-exec-1" />
        </TestWrapper>
      );
      fireEvent.click(screen.getByTestId('provideActionButton'));
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      act(() => {
        capturedOnSubmit!({ stepInputs: { approved: true } });
      });
      await waitFor(() => {
        expect(screen.getByTestId('provideActionButton')).toBeDisabled();
      });

      rerender(
        <TestWrapper queryClient={queryClient}>
          <ResumeExecutionButton {...defaultProps} waitingStepExecutionId="wait-step-exec-2" />
        </TestWrapper>
      );
      expect(screen.getByTestId('provideActionButton')).not.toBeDisabled();
    });

    it('does not lock a newly opened run when the previous run resume resolves late', async () => {
      let resolvePost: (value: unknown) => void = () => {};
      mockHttpPost.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolvePost = resolve;
          })
      );

      // Mirrors WorkflowExecutionFlyout: shared submit state reset on executionId change.
      const FlyoutLike = ({ executionId }: { executionId: string }) => {
        const [isSubmitting, setSubmitting] = React.useState(false);
        const [isSubmitted, setSubmitted] = React.useState(false);
        React.useEffect(() => {
          setSubmitting(false);
          setSubmitted(false);
        }, [executionId]);
        return (
          <ResumeExecutionButton
            {...defaultProps}
            executionId={executionId}
            submitState={{ isSubmitting, isSubmitted, setSubmitting, setSubmitted }}
          />
        );
      };

      const { rerender } = render(
        <TestWrapper queryClient={queryClient}>
          <FlyoutLike executionId="exec-1" />
        </TestWrapper>
      );

      fireEvent.click(screen.getByTestId('provideActionButton'));
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      act(() => {
        void capturedOnSubmit!({ stepInputs: {} });
      });
      await waitFor(() => expect(screen.getByTestId('provideActionButton')).toBeDisabled());

      rerender(
        <TestWrapper queryClient={queryClient}>
          <FlyoutLike executionId="exec-2" />
        </TestWrapper>
      );
      await waitFor(() => expect(screen.getByTestId('provideActionButton')).toBeEnabled());

      await act(async () => {
        resolvePost({});
      });

      expect(mockHttpPost.mock.calls[0][0]).toContain('exec-1');
      expect(screen.getByTestId('provideActionButton')).toBeEnabled();
    });

    it('does not re-enable shared submit state when a second instance mounts', async () => {
      const SharedResume = ({ showSecond }: { showSecond: boolean }) => {
        const [isSubmitting, setSubmitting] = React.useState(false);
        const [isSubmitted, setSubmitted] = React.useState(false);
        const submitState = { isSubmitting, isSubmitted, setSubmitting, setSubmitted };
        return (
          <>
            <ResumeExecutionButton {...defaultProps} submitState={submitState} />
            {showSecond && <ResumeExecutionButton {...defaultProps} submitState={submitState} />}
          </>
        );
      };

      const { rerender } = render(
        <TestWrapper queryClient={queryClient}>
          <SharedResume showSecond={false} />
        </TestWrapper>
      );

      fireEvent.click(screen.getByTestId('provideActionButton'));
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      act(() => {
        capturedOnSubmit!({ stepInputs: {} });
      });
      await waitFor(() => {
        expect(screen.getByTestId('provideActionButton')).toBeDisabled();
      });

      rerender(
        <TestWrapper queryClient={queryClient}>
          <SharedResume showSecond />
        </TestWrapper>
      );

      expect(
        screen
          .getAllByTestId('provideActionButton')
          .every((button) => button.hasAttribute('disabled'))
      ).toBe(true);
    });

    it('disables both instances when they share submit state', async () => {
      const SharedResume = () => {
        const [isSubmitting, setSubmitting] = React.useState(false);
        const [isSubmitted, setSubmitted] = React.useState(false);
        const submitState = { isSubmitting, isSubmitted, setSubmitting, setSubmitted };
        return (
          <>
            <ResumeExecutionButton {...defaultProps} submitState={submitState} />
            <ResumeExecutionButton {...defaultProps} submitState={submitState} />
          </>
        );
      };

      render(
        <TestWrapper queryClient={queryClient}>
          <SharedResume />
        </TestWrapper>
      );

      const buttons = screen.getAllByTestId('provideActionButton');
      expect(buttons).toHaveLength(2);
      fireEvent.click(buttons[0]);
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      act(() => {
        capturedOnSubmit!({ stepInputs: {} });
      });
      await waitFor(() => {
        expect(
          screen
            .getAllByTestId('provideActionButton')
            .every((button) => button.hasAttribute('disabled'))
        ).toBe(true);
      });
    });
  });

  describe('approval mode', () => {
    const approvalProps = {
      approvalLabels: { approveLabel: 'Approve', rejectLabel: 'Decline' },
      resumeMessage: 'Approve deployment?',
    };

    it('renders approve and reject buttons instead of the JSON modal flow', () => {
      renderComponent(approvalProps);
      expect(screen.getByTestId('waitForApprovalCallout')).toBeInTheDocument();
      expect(screen.getByTestId('approveActionButton')).toHaveTextContent('Approve');
      expect(screen.getByTestId('rejectActionButton')).toHaveTextContent('Decline');
      expect(screen.queryByTestId('provideActionButton')).not.toBeInTheDocument();
    });

    it('renders a markdown message inside the scroll region, with the actions outside it', () => {
      renderComponent({ ...approvalProps, resumeMessage: '**Approve** this' });
      const message = screen.getByTestId('waitForApprovalMessage');
      expect(message.querySelector('strong')).toHaveTextContent('Approve');
      expect(message).toHaveTextContent('Approve this');
      expect(message).not.toContainElement(screen.getByTestId('approveActionButton'));
      expect(message).not.toContainElement(screen.getByTestId('rejectActionButton'));
    });

    it('submits approved=true when Approve is clicked', async () => {
      renderComponent(approvalProps);
      fireEvent.click(screen.getByTestId('approveActionButton'));
      await waitFor(() => {
        expect(mockHttpPost).toHaveBeenCalledWith('/api/workflows/executions/exec-123/resume', {
          body: JSON.stringify({
            input: { approved: true },
            stepExecutionId: 'wait-step-exec-1',
          }),
          version: '2023-10-31',
        });
      });
    });

    it('submits approved=false when Decline is clicked', async () => {
      renderComponent(approvalProps);
      fireEvent.click(screen.getByTestId('rejectActionButton'));
      await waitFor(() => {
        expect(mockHttpPost).toHaveBeenCalledWith('/api/workflows/executions/exec-123/resume', {
          body: JSON.stringify({
            input: { approved: false },
            stepExecutionId: 'wait-step-exec-1',
          }),
          version: '2023-10-31',
        });
      });
    });

    it('shows loading only on the clicked button while both stay disabled', async () => {
      let resolvePost!: () => void;
      mockHttpPost.mockImplementationOnce(
        () => new Promise<void>((resolve) => (resolvePost = resolve))
      );

      renderComponent(approvalProps);
      fireEvent.click(screen.getByTestId('approveActionButton'));

      await waitFor(() => {
        expect(screen.getByTestId('approveActionButton')).toBeDisabled();
        expect(screen.getByTestId('rejectActionButton')).toBeDisabled();
      });
      expect(
        screen.getByTestId('approveActionButton').querySelector('.euiLoadingSpinner')
      ).not.toBeNull();
      expect(
        screen.getByTestId('rejectActionButton').querySelector('.euiLoadingSpinner')
      ).toBeNull();

      resolvePost();
      await waitFor(() => {
        expect(mockAddSuccess).toHaveBeenCalledTimes(1);
      });
    });
  });
});

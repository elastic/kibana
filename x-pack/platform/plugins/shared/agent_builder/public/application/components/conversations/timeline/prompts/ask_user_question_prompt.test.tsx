/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  AskUserQuestionPromptResponse,
  AskUserQuestionItem,
} from '@kbn/agent-builder-common/agents';
import { AGENT_BUILDER_EVENT_TYPES } from '@kbn/agent-builder-common/telemetry';
import { AskUserQuestionPrompt } from './ask_user_question_prompt';

const mockReportEvent = jest.fn();
const mockAddDangerToast = jest.fn();

jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      analytics: { reportEvent: mockReportEvent },
      notifications: { toasts: { addDanger: mockAddDangerToast, addSuccess: jest.fn() } },
    },
  }),
}));

const mockTextFilesCreate = jest.fn();
const mockTextFilesUpload = jest.fn();
jest.mock('../../../../hooks/use_agent_builder_service', () => ({
  useAgentBuilderServices: () => ({
    textFilesClient: { create: mockTextFilesCreate, upload: mockTextFilesUpload },
  }),
}));

jest.mock('../../../../hooks/use_conversation', () => ({
  useAgentId: () => 'agent-1',
}));

jest.mock('../../../../context/conversation/use_conversation_id', () => ({
  useConversationId: () => 'conv-1',
}));

const renderWithProviders = (ui: React.ReactElement) =>
  render(
    <I18nProvider>
      <EuiProvider>{ui}</EuiProvider>
    </I18nProvider>
  );

// The custom ("Be more specific") option has no visible label; its radio/checkbox
// input carries the row test-subj directly.
const getCustomCheckable = () => screen.getByTestId('agentBuilderAskUserQuestionPromptCustomRow');

const singleQuestion: AskUserQuestionItem[] = [
  {
    question: 'Pick a color',
    multi_select: false,
    options: [{ label: 'Red' }, { label: 'Blue' }],
  },
];

const multiQuestion: AskUserQuestionItem[] = [
  {
    question: 'Pick multiple animals',
    multi_select: true,
    options: [{ label: 'Cat' }, { label: 'Dog' }, { label: 'Bird' }],
  },
];

const threeQuestions: AskUserQuestionItem[] = [
  {
    question: 'Q1: pick one',
    multi_select: false,
    options: [{ label: 'A' }, { label: 'B' }],
  },
  {
    question: 'Q2: pick many',
    multi_select: true,
    options: [{ label: 'X' }, { label: 'Y' }, { label: 'Z' }],
  },
  {
    question: 'Q3: pick one',
    multi_select: false,
    options: [{ label: 'P' }, { label: 'Q' }],
  },
];

describe('AskUserQuestionPrompt', () => {
  beforeEach(() => {
    mockReportEvent.mockClear();
    mockAddDangerToast.mockClear();
    mockTextFilesCreate.mockClear();
    mockTextFilesUpload.mockClear();
  });

  describe('Keyboard focus', () => {
    it('focuses the first option on mount', () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={jest.fn()} />
      );
      expect(screen.getByLabelText('Red')).toHaveFocus();
    });

    it('focuses the first option of the next question after auto-advancing', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={threeQuestions} onSubmit={jest.fn()} />
      );
      await userEvent.click(screen.getByLabelText('A'));
      expect(screen.getByLabelText('X')).toHaveFocus();
    });

    it('ArrowDown moves focus without checking the option or auto-advancing', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={onSubmit} />
      );
      await userEvent.keyboard('{ArrowDown}');

      expect(screen.getByLabelText('Blue')).toHaveFocus();
      expect(screen.getByLabelText('Blue')).not.toBeChecked();
      expect(screen.getByLabelText('Red')).not.toBeChecked();
      expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('wraps focus around to the custom row and back with arrow keys', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={jest.fn()} />
      );
      await userEvent.keyboard('{ArrowUp}');
      expect(getCustomCheckable().querySelector('input')).toHaveFocus();

      await userEvent.keyboard('{ArrowDown}');
      expect(screen.getByLabelText('Red')).toHaveFocus();
    });

    it('moves focus to the custom text input once the custom row is selected via keyboard', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={jest.fn()} />
      );
      await userEvent.keyboard('{ArrowUp}'); // focus the custom row, not checked yet
      expect(screen.getByRole('textbox')).not.toHaveFocus();

      await userEvent.keyboard(' '); // Space selects the focused custom row
      expect(screen.getByRole('textbox')).toHaveFocus();
    });

    it('re-focuses the custom text input when re-selecting an already-checked custom row', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={jest.fn()} />
      );
      await userEvent.keyboard('{ArrowUp}');
      await userEvent.keyboard(' '); // first select — focuses the textbox
      expect(screen.getByRole('textbox')).toHaveFocus();

      // Move focus back to the already-checked custom row
      getCustomCheckable().querySelector('input')?.focus();
      expect(screen.getByRole('textbox')).not.toHaveFocus();

      // Picking it again should still work, even though it's already checked
      await userEvent.keyboard(' ');
      expect(screen.getByRole('textbox')).toHaveFocus();
    });

    it('Tab from the options group skips the custom text field, landing on Skip', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={jest.fn()} />
      );
      // Red is focused automatically when the component loads
      await userEvent.tab();
      expect(screen.getByRole('button', { name: 'Skip question' })).toHaveFocus();
      expect(screen.getByRole('textbox')).not.toHaveFocus();
    });

    it('Tab from the options group on a non-final question also lands on Skip', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={threeQuestions} onSubmit={jest.fn()} />
      );
      await userEvent.tab();
      expect(screen.getByRole('button', { name: 'Skip question' })).toHaveFocus();
    });

    it('focuses the Submit button after picking an option on the final question', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={jest.fn()} />
      );
      await userEvent.click(screen.getByLabelText('Red'));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Submit' })).toHaveFocus());
    });

    it('does not steal focus to Submit when picking an option on a non-final question', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={threeQuestions} onSubmit={jest.fn()} />
      );
      await userEvent.click(screen.getByLabelText('A'));
      expect(screen.getByLabelText('X')).toHaveFocus();
    });

    it('Tab from the custom field jumps straight to Submit once it is usable', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={jest.fn()} />
      );
      await userEvent.type(screen.getByRole('textbox'), 'teal');
      await userEvent.tab();
      expect(screen.getByRole('button', { name: 'Submit' })).toHaveFocus();
    });

    it('Tab from an empty, unselected custom field falls back to native order', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={threeQuestions} onSubmit={jest.fn()} />
      );
      screen.getByRole('textbox').focus();
      await userEvent.tab();
      // Back is disabled here, so Tab goes to Skip instead
      expect(screen.getByRole('button', { name: 'Skip question' })).toHaveFocus();
    });
  });

  describe('Confirm gating', () => {
    it('Confirm is disabled until the current question is answered', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={jest.fn()} />
      );
      const confirm = screen.getByRole('button', { name: 'Submit' });
      expect(confirm).toBeDisabled();

      await userEvent.click(screen.getByLabelText('Red'));
      expect(confirm).toBeEnabled();
    });

    it('Confirm becomes enabled when only "Other" text is provided', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={jest.fn()} />
      );
      const confirm = screen.getByRole('button', { name: 'Submit' });
      expect(confirm).toBeDisabled();

      await userEvent.type(screen.getByRole('textbox'), 'magenta');
      expect(confirm).toBeEnabled();
    });
  });

  describe('single-select submission', () => {
    it('Confirm on the only question fires onSubmit with { choice: [N] }', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={onSubmit} />
      );
      await userEvent.click(screen.getByLabelText('Blue'));
      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
      expect(onSubmit).toHaveBeenCalledWith({
        answers: [{ choice: [1] }],
      } satisfies AskUserQuestionPromptResponse);
    });
  });

  describe('single-select auto-advance', () => {
    it('advances to the next question immediately on pick, without clicking Continue', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={threeQuestions} onSubmit={onSubmit} />
      );
      await userEvent.click(screen.getByLabelText('A'));
      expect(screen.getByRole('heading', { name: 'Q2: pick many' })).toBeInTheDocument();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('does not auto-submit when the picked option is on the final question', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={onSubmit} />
      );
      await userEvent.click(screen.getByLabelText('Blue'));
      expect(onSubmit).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled();

      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
      expect(onSubmit).toHaveBeenCalledWith({
        answers: [{ choice: [1] }],
      } satisfies AskUserQuestionPromptResponse);
    });
  });

  describe('multi-select selection', () => {
    it('encodes multiple checked options as a sorted choice array', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={multiQuestion} onSubmit={onSubmit} />
      );
      await userEvent.click(screen.getByLabelText('Cat'));
      await userEvent.click(screen.getByLabelText('Bird'));
      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
      expect(onSubmit).toHaveBeenCalledWith({
        answers: [{ choice: [0, 2] }],
      } satisfies AskUserQuestionPromptResponse);
    });

    it('combines choice + custom in multi-select mode', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={multiQuestion} onSubmit={onSubmit} />
      );
      await userEvent.click(screen.getByLabelText('Cat'));
      await userEvent.type(screen.getByRole('textbox'), 'Fish');
      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
      expect(onSubmit).toHaveBeenCalledWith({
        answers: [{ choice: [0], custom: 'Fish' }],
      } satisfies AskUserQuestionPromptResponse);
    });

    it('drops custom from the payload when the "Other" checkbox is unchecked', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={multiQuestion} onSubmit={onSubmit} />
      );
      await userEvent.type(screen.getByRole('textbox'), 'Fish');
      await userEvent.click(screen.getByLabelText('Cat'));

      // explicitly uncheck the "Other" checkbox
      await userEvent.click(getCustomCheckable());

      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
      expect(onSubmit).toHaveBeenCalledWith({
        answers: [{ choice: [0] }],
      } satisfies AskUserQuestionPromptResponse);
    });
  });

  describe('custom option selection + validation', () => {
    it('shows an error and blocks submit when custom is selected but empty', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={onSubmit} />
      );
      await userEvent.click(getCustomCheckable());
      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));

      expect(onSubmit).not.toHaveBeenCalled();
      expect(
        screen.getByText('Enter a response or choose a different option.')
      ).toBeInTheDocument();
    });

    it('clears the error and submits once text is entered', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={onSubmit} />
      );
      await userEvent.click(getCustomCheckable());
      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
      expect(
        screen.getByText('Enter a response or choose a different option.')
      ).toBeInTheDocument();

      await userEvent.type(screen.getByRole('textbox'), 'teal');
      expect(
        screen.queryByText('Enter a response or choose a different option.')
      ).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
      expect(onSubmit).toHaveBeenCalledWith({
        answers: [{ custom: 'teal' }],
      } satisfies AskUserQuestionPromptResponse);
    });

    it('errors when the custom checkbox stays checked but its text is cleared (multi-select)', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={multiQuestion} onSubmit={onSubmit} />
      );
      const otherInput = screen.getByRole('textbox');
      await userEvent.type(otherInput, 'Fish');
      await userEvent.clear(otherInput);

      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
      expect(onSubmit).not.toHaveBeenCalled();
      expect(
        screen.getByText('Enter a response or choose a different option.')
      ).toBeInTheDocument();
    });
  });

  describe('single-select "Other" exclusivity', () => {
    it('typing into "Other" clears the predefined radio', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={onSubmit} />
      );
      await userEvent.click(screen.getByLabelText('Red'));
      await userEvent.type(screen.getByRole('textbox'), 'green');
      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
      expect(onSubmit).toHaveBeenCalledWith({
        answers: [{ custom: 'green' }],
      } satisfies AskUserQuestionPromptResponse);
    });

    it('clicking a predefined radio deselects custom but keeps its text', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={onSubmit} />
      );
      const otherInput = screen.getByRole('textbox');
      await userEvent.type(otherInput, 'green');
      await userEvent.click(screen.getByLabelText('Blue'));

      // Text stays in the field even though custom is no longer the selected answer.
      expect(otherInput).toHaveValue('green');

      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
      expect(onSubmit).toHaveBeenCalledWith({
        answers: [{ choice: [1] }],
      } satisfies AskUserQuestionPromptResponse);
    });

    it('preserves the custom text across a deselect → reselect round-trip', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={onSubmit} />
      );
      const otherInput = screen.getByRole('textbox');
      await userEvent.type(otherInput, 'green');
      // Switch away to a predefined option, then back to custom.
      await userEvent.click(screen.getByLabelText('Red'));
      await userEvent.click(getCustomCheckable());

      expect(otherInput).toHaveValue('green');
      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
      expect(onSubmit).toHaveBeenCalledWith({
        answers: [{ custom: 'green' }],
      } satisfies AskUserQuestionPromptResponse);
    });
  });

  describe('Skip', () => {
    it('Skip on a non-final question advances and records { skipped: true }', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={threeQuestions} onSubmit={onSubmit} />
      );
      await userEvent.click(screen.getByRole('button', { name: 'Skip question' }));
      // advanced — Q2 visible
      expect(screen.getByRole('heading', { name: 'Q2: pick many' })).toBeInTheDocument();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('Skip on the final question submits immediately', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={onSubmit} />
      );
      await userEvent.click(screen.getByRole('button', { name: 'Skip question' }));
      expect(onSubmit).toHaveBeenCalledWith({
        answers: [{ skipped: true }],
      } satisfies AskUserQuestionPromptResponse);
    });
  });

  describe('Back navigation', () => {
    it('Back is disabled on the first question', () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={threeQuestions} onSubmit={jest.fn()} />
      );
      expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    });

    it('returns to the previous question with its prior answer preserved', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={threeQuestions} onSubmit={onSubmit} />
      );
      // Q1: pick A and confirm → advance
      await userEvent.click(screen.getByLabelText('A'));
      await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
      // Now on Q2 — Back becomes available
      await userEvent.click(screen.getByRole('button', { name: 'Back' }));
      // Q1 visible again with A still checked
      expect(screen.getByRole('heading', { name: 'Q1: pick one' })).toBeInTheDocument();
      expect(screen.getByLabelText('A')).toBeChecked();
    });

    it('focuses the previously selected answer, not the first option', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={threeQuestions} onSubmit={jest.fn()} />
      );
      // Q1: pick B (not the first option) → auto-advances to Q2
      await userEvent.click(screen.getByLabelText('B'));
      await userEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getByLabelText('B')).toHaveFocus();
    });

    it('Tab from an already-answered question (after Back) goes to Continue, not Back', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={threeQuestions} onSubmit={jest.fn()} />
      );
      await userEvent.click(screen.getByLabelText('A'));
      await userEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getByLabelText('A')).toHaveFocus();

      await userEvent.tab();
      expect(screen.getByRole('button', { name: 'Continue' })).toHaveFocus();
    });
  });

  describe('Confirm advance vs submit', () => {
    it('Confirm on a non-final question advances without calling onSubmit', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={threeQuestions} onSubmit={onSubmit} />
      );
      await userEvent.click(screen.getByLabelText('A'));
      await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
      expect(onSubmit).not.toHaveBeenCalled();
      expect(screen.getByRole('heading', { name: 'Q2: pick many' })).toBeInTheDocument();
    });

    it('Confirm on the final question submits the assembled answers array', async () => {
      const onSubmit = jest.fn();
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={threeQuestions} onSubmit={onSubmit} />
      );
      // Q1: A
      await userEvent.click(screen.getByLabelText('A'));
      await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
      // Q2: skip
      await userEvent.click(screen.getByRole('button', { name: 'Skip question' }));
      // Q3: custom text
      await userEvent.type(screen.getByRole('textbox'), 'free text');
      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));

      expect(onSubmit).toHaveBeenCalledWith({
        answers: [{ choice: [0] }, { skipped: true }, { custom: 'free text' }],
      } satisfies AskUserQuestionPromptResponse);
    });
  });

  describe('Telemetry', () => {
    it('fires HitlPromptShown on mount', () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={jest.fn()} />
      );
      expect(mockReportEvent).toHaveBeenCalledWith(
        AGENT_BUILDER_EVENT_TYPES.HitlPromptShown,
        expect.objectContaining({ prompt_id: 'p1', total_questions: 1 })
      );
    });

    it('fires HitlQuestionAnswered with outcome=answered on Submit', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={jest.fn()} />
      );
      await userEvent.click(screen.getByLabelText('Red'));
      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
      expect(mockReportEvent).toHaveBeenCalledWith(
        AGENT_BUILDER_EVENT_TYPES.HitlQuestionAnswered,
        expect.objectContaining({
          prompt_id: 'p1',
          outcome: 'answered',
          question_index: 0,
          is_multi_select: false,
          selected_option_count: 1,
          used_custom_text: false,
        })
      );
    });

    it('fires HitlQuestionAnswered with outcome=skipped on Skip', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={jest.fn()} />
      );
      await userEvent.click(screen.getByRole('button', { name: 'Skip question' }));
      expect(mockReportEvent).toHaveBeenCalledWith(
        AGENT_BUILDER_EVENT_TYPES.HitlQuestionAnswered,
        expect.objectContaining({ outcome: 'skipped', selected_option_count: 0 })
      );
    });

    it('fires HitlQuestionAnswered with used_custom_text=true when Other is filled', async () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={singleQuestion} onSubmit={jest.fn()} />
      );
      await userEvent.type(screen.getByRole('textbox'), 'magenta');
      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
      expect(mockReportEvent).toHaveBeenCalledWith(
        AGENT_BUILDER_EVENT_TYPES.HitlQuestionAnswered,
        expect.objectContaining({ outcome: 'answered', used_custom_text: true })
      );
    });
  });

  describe('file questions', () => {
    const fileQuestion: AskUserQuestionItem = {
      question: 'Upload your Sentinel rules export',
      response_type: 'file',
      multi_select: false,
    };
    const selectQuestion: AskUserQuestionItem = {
      question: 'Pick a color',
      multi_select: false,
      options: [{ label: 'Red' }, { label: 'Blue' }],
    };

    const pickFile = async (container: HTMLElement, file: File) => {
      const input = container.querySelector('input[type="file"]');
      expect(input).not.toBeNull();
      // applyAccept: false — the browser's accept filter is dialog-only; a dropped or force-picked
      // unsupported file still reaches onChange, and the upload validation must reject it.
      await userEvent.setup({ applyAccept: false }).upload(input as HTMLInputElement, file);
    };

    beforeEach(() => {
      mockTextFilesCreate.mockResolvedValue({ file: { id: 'file-xyz' } });
      mockTextFilesUpload.mockResolvedValue(undefined);
    });

    it('should show a file picker for a file question', () => {
      renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={[fileQuestion]} onSubmit={jest.fn()} />
      );

      expect(screen.getByTestId('agentBuilderAskUserQuestionPromptFilePicker')).toBeInTheDocument();
      // options and the custom row are not offered for a file question
      expect(
        screen.queryByTestId('agentBuilderAskUserQuestionPromptCustomRow')
      ).not.toBeInTheDocument();
    });

    it('should keep Continue disabled until the upload finishes', async () => {
      const uploadGate = Promise.withResolvers<void>();
      mockTextFilesUpload.mockReturnValue(uploadGate.promise);
      const { container } = renderWithProviders(
        <AskUserQuestionPrompt
          promptId="p1"
          questions={[fileQuestion, selectQuestion]}
          onSubmit={jest.fn()}
        />
      );

      const continueButton = screen.getByRole('button', { name: 'Continue' });
      expect(continueButton).toBeDisabled();

      await pickFile(container, new File(['{}'], 'rules.json'));
      // still uploading — no answer yet
      expect(continueButton).toBeDisabled();
      expect(mockTextFilesCreate).toHaveBeenCalledWith({
        name: 'rules.json',
        mimeType: 'application/json',
      });

      await act(async () => uploadGate.resolve());
      await waitFor(() => expect(continueButton).toBeEnabled());
    });

    it('should answer a file question with the uploaded attachment id as custom', async () => {
      const onSubmit = jest.fn();
      const { container } = renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={[fileQuestion]} onSubmit={onSubmit} />
      );

      const file = new File(['{}'], 'rules.json');
      await pickFile(container, file);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled());
      await userEvent.click(screen.getByRole('button', { name: 'Submit' }));

      expect(onSubmit).toHaveBeenCalledTimes(1);
      const [response, attachments] = onSubmit.mock.calls[0];
      expect(response.answers[0].custom).toEqual(expect.any(String));
      expect(attachments).toEqual([
        {
          id: response.answers[0].custom,
          type: 'text_file',
          description: 'rules.json',
          data: {
            file_id: 'file-xyz',
            name: 'rules.json',
            mime_type: 'application/json',
            size: file.size,
          },
        },
      ]);
    });

    it('should reject an unsupported file and keep Submit disabled', async () => {
      const onSubmit = jest.fn();
      const { container } = renderWithProviders(
        <AskUserQuestionPrompt promptId="p1" questions={[fileQuestion]} onSubmit={onSubmit} />
      );

      await pickFile(container, new File(['x'], 'rules.csv'));

      await waitFor(() => expect(mockAddDangerToast).toHaveBeenCalledTimes(1));
      expect(mockTextFilesCreate).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();
      expect(onSubmit).not.toHaveBeenCalled();
    });
  });
});

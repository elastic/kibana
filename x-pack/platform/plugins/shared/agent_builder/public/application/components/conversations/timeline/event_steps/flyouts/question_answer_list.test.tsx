/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, screen } from '@testing-library/react';
import type { AskUserQuestionAnswer, AskUserQuestionItem } from '@kbn/agent-builder-common/agents';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import { QuestionAnswerList } from './question_answer_list';

const mockConversationAttachments: { attachments: VersionedAttachment[] } = { attachments: [] };
jest.mock('../../../../../hooks/use_conversation', () => ({
  useConversation: () => ({
    conversation: { attachments: mockConversationAttachments.attachments },
  }),
}));

const renderWithProviders = (ui: React.ReactElement) =>
  render(
    <I18nProvider>
      <EuiProvider>{ui}</EuiProvider>
    </I18nProvider>
  );

const fileQuestion: AskUserQuestionItem = {
  question: 'Upload your Sentinel rules export',
  response_type: 'file',
  multi_select: false,
};

const makeFileAttachment = (id: string, name: string): VersionedAttachment => ({
  id,
  type: AttachmentType.textFile,
  versions: [
    {
      version: 1,
      data: { file_id: `blob-${id}`, name, mime_type: 'application/json', size: 42 },
      created_at: '2026-01-01T00:00:00.000Z',
      content_hash: 'x',
    },
  ],
  current_version: 1,
  active: true,
  description: name,
});

describe('QuestionAnswerList', () => {
  beforeEach(() => {
    mockConversationAttachments.attachments = [];
  });

  it('should show the uploaded file name as the answer to a file question', () => {
    mockConversationAttachments.attachments = [makeFileAttachment('att-1', 'rules.json')];

    const { container } = renderWithProviders(
      <QuestionAnswerList questions={[fileQuestion]} answers={[{ custom: 'att-1' }]} />
    );

    expect(screen.getByText('rules.json')).toBeInTheDocument();
    expect(screen.getByTestId('agentBuilderQuestionFileAnswer')).toBeInTheDocument();
    expect(container.querySelector('[data-euiicon-type="document"]')).toBeInTheDocument();
    // the raw attachment id is not shown when the file resolves
    expect(screen.queryByText('att-1')).not.toBeInTheDocument();
  });

  it('should show a file answer verbatim when the attachment no longer resolves', () => {
    renderWithProviders(
      <QuestionAnswerList questions={[fileQuestion]} answers={[{ custom: 'gone-1' }]} />
    );

    expect(screen.getByText('gone-1')).toBeInTheDocument();
    expect(screen.queryByTestId('agentBuilderQuestionFileAnswer')).not.toBeInTheDocument();
  });

  it('should show a skipped file question as skipped', () => {
    renderWithProviders(
      <QuestionAnswerList questions={[fileQuestion]} answers={[{ skipped: true }]} />
    );

    expect(screen.getByText('Skipped')).toBeInTheDocument();
  });

  it('should keep rendering select answers with the Custom tag', () => {
    const selectQuestion: AskUserQuestionItem = {
      question: 'Pick a color',
      multi_select: false,
      options: [{ label: 'Red' }, { label: 'Blue' }],
    };
    const answers: AskUserQuestionAnswer[] = [{ choice: [0], custom: 'teal' }];

    renderWithProviders(<QuestionAnswerList questions={[selectQuestion]} answers={answers} />);

    expect(screen.getByText(/Red/)).toBeInTheDocument();
    expect(screen.getByText(/Custom/)).toBeInTheDocument();
  });
});

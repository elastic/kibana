/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import { useCurrentUser } from '../../../../hooks/use_current_user';
import { useUserProfiles } from '../../../../hooks/use_user_profiles';
import { ConversationOriginType } from '@kbn/agent-builder-common';
import { useHasOtherAuthors } from '../use_has_other_authors';
import { UserMessage } from './user_message';
import { ResponseActions } from '../response/response_actions';
import { UserMessageAttachmentTiles } from './user_message_attachment_tiles';
import { isTileAttachment, useUserMessageFiles } from './use_user_message_files';
import { AttachmentReferences } from '../attachments/attachment_references';
import { useResolvedAttachmentReferences } from '../attachments/use_resolved_attachment_references';
import type { ResolvedReference } from '../attachments/use_resolved_attachment_references';
import type { UserMessageFile } from './use_user_message_files';
import { useUserMessageThumbnails } from './use_user_message_thumbnails';
import type { UserMessageThumbnail } from './use_user_message_thumbnails';

jest.mock('../use_has_other_authors', () => ({
  useHasOtherAuthors: jest.fn(),
}));

jest.mock('../../../../hooks/use_current_user', () => ({
  useCurrentUser: jest.fn(),
}));

jest.mock('../../../../hooks/use_user_profiles', () => ({
  useUserProfiles: jest.fn(),
}));

jest.mock('../response/response_actions', () => ({
  ResponseActions: jest.fn(() => <div data-test-subj="agentBuilderUserMessageActions" />),
}));

jest.mock('../attachments/attachment_references', () => ({
  AttachmentReferences: jest.fn(() => <div data-test-subj="agentBuilderUserMessageAttachments" />),
}));

jest.mock('../../../../context/conversation/conversation_context', () => ({
  useConversationContext: jest.fn(() => ({ isEmbeddedContext: false })),
}));

jest.mock('./user_message_attachment_tiles', () => ({
  UserMessageAttachmentTiles: jest.fn(() => <div data-test-subj="agentBuilderUserMessageTiles" />),
}));

jest.mock('./use_user_message_thumbnails');
jest.mock('../attachments/use_resolved_attachment_references');
jest.mock('./use_user_message_files');

const mockUseCurrentUser = jest.mocked(useCurrentUser);
const mockUseUserMessageThumbnails = jest.mocked(useUserMessageThumbnails);
const mockUseUserMessageFiles = jest.mocked(useUserMessageFiles);
const mockUseUserProfiles = jest.mocked(useUserProfiles);
const MockResponseActions = jest.mocked(ResponseActions);
const MockUserMessageAttachmentTiles = jest.mocked(UserMessageAttachmentTiles);
const MockAttachmentReferences = jest.mocked(AttachmentReferences);
const mockUseResolvedAttachmentReferences = jest.mocked(useResolvedAttachmentReferences);

const otherReference: ResolvedReference = {
  attachment: { id: 'attachment-1', type: 'text', versions: [], current_version: 1, active: true },
  version: 1,
  operation: 'created',
  actor: 'user',
};

const thumbnail: UserMessageThumbnail = {
  key: 'img1-v1',
  attachmentId: 'img1',
  thumbnailUrl: 'data:image/png;base64,abc',
  label: 'photo.png',
  name: 'photo.png',
  order: 0,
};

const file: UserMessageFile = {
  key: 'doc1-v1',
  attachmentId: 'doc1',
  name: 'notes.md',
  mimeType: 'text/markdown',
  order: 1,
};

const currentUser = {
  uid: 'current-user',
  enabled: true,
  user: {
    username: 'alice',
    full_name: 'Alice Maria',
  },
  data: {
    avatar: {
      initials: 'AM',
    },
  },
} as UserProfileWithAvatar;

describe('UserMessage', () => {
  beforeEach(() => {
    jest.mocked(useHasOtherAuthors).mockReturnValue(true);
    MockResponseActions.mockClear();
    MockUserMessageAttachmentTiles.mockClear();
    mockUseUserMessageThumbnails.mockReturnValue([]);
    mockUseUserMessageFiles.mockReturnValue([]);
    mockUseResolvedAttachmentReferences.mockReturnValue([]);
    mockUseCurrentUser.mockReturnValue({
      currentUser,
      isLoading: false,
      error: null,
    } as ReturnType<typeof useCurrentUser>);
    mockUseUserProfiles.mockReturnValue({
      data: [currentUser],
    } as unknown as ReturnType<typeof useUserProfiles>);
  });

  it('tells ResponseActions to copy the prompt, not the response', () => {
    render(
      <UserMessage
        input="hello agent"
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
      />
    );

    const [props] = MockResponseActions.mock.calls[0];
    expect(props.content).toBe('hello agent');
    expect(props.copyTarget).toBe('prompt');
  });

  it('copies the readable text, not the badge links', () => {
    render(
      <UserMessage
        input="[@Elastic AI Agent](mention://agent-1?kind=agent) hello"
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
      />
    );

    const [props] = MockResponseActions.mock.calls[0];
    expect(props.content).toBe('@Elastic AI Agent hello');
  });

  it("puts the current user's message on the right, the avatar after the name", () => {
    render(
      <UserMessage
        input="Show me the preview"
        author={{ id: 'current-user', username: 'alice', full_name: 'Alice Maria' }}
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
        attachmentRefs={[{ attachment_id: 'attachment-1', version: 1 }]}
      />
    );

    const layout = screen.getByTestId('agentBuilderUserMessageLayout');
    const avatar = screen.getByTestId('agentBuilderUserMessageAvatar');
    const content = screen.getByTestId('agentBuilderUserMessageContent');
    const footer = screen.getByTestId('agentBuilderUserMessageFooter');
    const header = avatar.parentElement;

    expect(screen.getByText('AM')).toBeInTheDocument();
    expect(header).toContainElement(screen.getByText('Alice Maria'));
    expect(content).toContainElement(screen.getByText('Show me the preview'));
    expect(footer).toContainElement(screen.getByTestId('agentBuilderUserMessageActions'));
    expect(Array.from(layout.children)).toEqual([header, content, footer]);
    expect(header).toHaveStyleRule('flex-direction', 'row-reverse');
    expect(layout).toHaveStyleRule('align-items', 'flex-end');
  });

  it('lists the other attachments without the "Added" heading', () => {
    mockUseResolvedAttachmentReferences.mockReturnValue([otherReference]);
    render(
      <UserMessage
        input="Show me the preview"
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
        attachmentRefs={[{ attachment_id: 'attachment-1', version: 1 }]}
      />
    );

    expect(MockAttachmentReferences).toHaveBeenCalledWith(
      expect.objectContaining({ showLabel: false }),
      expect.anything()
    );
  });

  it("puts another person's message on the left, the avatar before the name", () => {
    render(
      <UserMessage
        input="Seeing it too"
        author={{ id: 'other-user', username: 'bob', full_name: 'Bob Stone' }}
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
      />
    );

    const layout = screen.getByTestId('agentBuilderUserMessageLayout');
    const avatar = screen.getByTestId('agentBuilderUserMessageAvatar');

    expect(avatar.parentElement).toHaveStyleRule('flex-direction', 'row');
    expect(layout).toHaveStyleRule('align-items', 'flex-start');
  });

  it("reaches back for another person's steer, so its avatar lines up with the agent's", () => {
    render(
      <UserMessage
        input="Make it shorter"
        author={{ id: 'other-user', username: 'bob', full_name: 'Bob Stone' }}
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
        isSteer
      />
    );

    const layout = screen.getByTestId('agentBuilderUserMessageLayout');
    expect(layout).toHaveStyleRule('margin-inline-start', 'calc(-1 * calc(24px + 12px))');
    expect(layout).toHaveStyleRule('inline-size', 'calc(100% - calc(-1 * calc(24px + 12px)))');
  });

  it("does not move another person's message that is not a steer", () => {
    render(
      <UserMessage
        input="Seeing it too"
        author={{ id: 'other-user', username: 'bob', full_name: 'Bob Stone' }}
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
      />
    );

    expect(screen.getByTestId('agentBuilderUserMessageLayout')).not.toHaveStyleRule(
      'margin-inline-start',
      expect.anything()
    );
  });

  describe('a steer the agent has not read', () => {
    const steerStatus = 'Waiting for the agent';

    it('shows the status in the footer row in place of the time', () => {
      render(
        <UserMessage
          input="Make it shorter"
          isPendingCurrentRound={false}
          startedAt="2020-03-04T10:30:00.000Z"
          steerStatus={steerStatus}
        />
      );

      const footer = screen.getByTestId('agentBuilderUserMessageFooter');
      expect(footer).toContainElement(screen.getByTestId('agentBuilderUserMessageSteerStatus'));
      expect(footer).toHaveTextContent('Waiting for the agent');
      expect(footer.querySelector('time')).not.toBeInTheDocument();
    });

    it('puts the status at the edge of the bubble, before the copy action', () => {
      render(
        <UserMessage
          input="Make it shorter"
          isPendingCurrentRound={false}
          startedAt="2020-03-04T10:30:00.000Z"
          steerStatus={steerStatus}
        />
      );

      const footer = screen.getByTestId('agentBuilderUserMessageFooter');
      expect(footer.firstElementChild).toBe(
        screen.getByTestId('agentBuilderUserMessageSteerStatus')
      );
    });

    it('keeps the status in view when the message is not hovered', () => {
      render(
        <UserMessage
          input="Make it shorter"
          isPendingCurrentRound={false}
          startedAt="2020-03-04T10:30:00.000Z"
          steerStatus={steerStatus}
        />
      );

      expect(screen.getByTestId('agentBuilderUserMessageSteerStatus')).not.toHaveStyleRule(
        'opacity',
        '0'
      );
      expect(screen.getByTestId('agentBuilderUserMessageActions').parentElement).toHaveStyleRule(
        'opacity',
        '0'
      );
    });

    it("sets another person's steer in by the agent's text inset", () => {
      render(
        <UserMessage
          input="Make it shorter"
          author={{ id: 'other-user', username: 'bob', full_name: 'Bob Stone' }}
          isPendingCurrentRound={false}
          startedAt="2020-03-04T10:30:00.000Z"
          steerStatus={steerStatus}
        />
      );

      expect(screen.getByTestId('agentBuilderUserMessageLayout')).toHaveStyleRule(
        'margin-inline-start',
        'calc(24px + 12px)'
      );
    });

    it("does not set in the current user's steer", () => {
      render(
        <UserMessage
          input="Make it shorter"
          author={{ id: 'current-user', username: 'alice', full_name: 'Alice Maria' }}
          isPendingCurrentRound={false}
          startedAt="2020-03-04T10:30:00.000Z"
          steerStatus={steerStatus}
        />
      );

      expect(screen.getByTestId('agentBuilderUserMessageLayout')).not.toHaveStyleRule(
        'margin-inline-start',
        expect.anything()
      );
    });
  });

  it('shows the time in the footer row, not in the header', () => {
    render(
      <UserMessage
        input="hello agent"
        isPendingCurrentRound={false}
        startedAt="2020-03-04T10:48:00.000Z"
      />
    );

    const footer = screen.getByTestId('agentBuilderUserMessageFooter');
    const header = screen.getByTestId('agentBuilderUserMessageAvatar').parentElement;

    expect(footer).toHaveTextContent(/Mar 4, 2020 at \d{2}:\d{2} (AM|PM)/);
    expect(header).not.toHaveTextContent(/\d{2}:\d{2}/);
  });

  it('shows the time but no copy action when the message has no text', () => {
    render(
      <UserMessage
        input=""
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
        attachmentRefs={[{ attachment_id: 'file-1', version: 1 }]}
      />
    );

    const footer = screen.getByTestId('agentBuilderUserMessageFooter');
    expect(footer.querySelector('time')).toBeInTheDocument();
    expect(footer.querySelector('button')).not.toBeInTheDocument();
  });

  it('renders UserMessageAttachmentTiles inside the panel when attachments are present', () => {
    render(
      <UserMessage
        input="Show me the preview"
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
        attachmentRefs={[{ attachment_id: 'img1', version: 1 }]}
      />
    );

    expect(screen.getByTestId('agentBuilderUserMessageTiles')).toBeInTheDocument();
  });

  it('passes hoveredAttachmentName=null initially to UserMessageAttachmentTiles', () => {
    render(
      <UserMessage
        input="hello"
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
        attachmentRefs={[{ attachment_id: 'img1', version: 1 }]}
      />
    );

    const [props] = MockUserMessageAttachmentTiles.mock.calls[0];
    expect(props.hoveredAttachmentName).toBeNull();
  });

  describe('when the message has no text', () => {
    const renderMessage = (input: string) =>
      render(
        <UserMessage
          input={input}
          isPendingCurrentRound={false}
          startedAt="2026-01-01T00:00:00.000Z"
          attachmentRefs={[{ attachment_id: 'txt1', version: 1 }]}
        />
      );

    it.each([
      ['an empty string', ''],
      ['only whitespace', '  \n '],
    ])('hides the bubble and the copy button when the text is %s', (_, input) => {
      renderMessage(input);

      expect(screen.queryByLabelText('User input')).not.toBeInTheDocument();
      expect(screen.queryByTestId('agentBuilderUserMessageTiles')).not.toBeInTheDocument();
      expect(screen.queryByTestId('agentBuilderUserMessageActions')).not.toBeInTheDocument();
    });

    it('keeps the bubble with the other attachments when there is no text', () => {
      mockUseResolvedAttachmentReferences.mockReturnValue([otherReference]);

      renderMessage('');

      expect(screen.getByTestId('agentBuilderUserMessageAvatar')).toBeInTheDocument();
      expect(screen.getByTestId('agentBuilderUserMessageContent')).toContainElement(
        screen.getByTestId('agentBuilderUserMessageAttachments')
      );
    });

    it('keeps the bubble with the images when there are image thumbnails', () => {
      mockUseUserMessageThumbnails.mockReturnValue([thumbnail]);

      renderMessage('');

      expect(screen.getByLabelText('User input')).toBeInTheDocument();
      expect(screen.getByTestId('agentBuilderUserMessageTiles')).toBeInTheDocument();
      expect(screen.queryByTestId('agentBuilderUserMessageActions')).not.toBeInTheDocument();
    });

    it('keeps the bubble with the file tile when there is a document', () => {
      mockUseUserMessageFiles.mockReturnValue([file]);

      renderMessage('');

      expect(screen.getByLabelText('User input')).toBeInTheDocument();
      expect(screen.getByTestId('agentBuilderUserMessageTiles')).toBeInTheDocument();
      expect(screen.queryByTestId('agentBuilderUserMessageActions')).not.toBeInTheDocument();
    });
  });

  it('keeps the attachments that show as tiles out of the references list', () => {
    mockUseResolvedAttachmentReferences.mockReturnValue([otherReference]);
    render(
      <UserMessage
        input="hello"
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
      />
    );

    const [props] = MockAttachmentReferences.mock.calls[0];
    expect(props.isExcluded).toBe(isTileAttachment);
  });

  it('passes the files to UserMessageAttachmentTiles', () => {
    mockUseUserMessageFiles.mockReturnValue([file]);

    render(
      <UserMessage
        input="hello"
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
      />
    );

    const [props] = MockUserMessageAttachmentTiles.mock.calls[0];
    expect(props.files).toEqual([file]);
  });

  it('passes the thumbnails to UserMessageAttachmentTiles', () => {
    mockUseUserMessageThumbnails.mockReturnValue([thumbnail]);

    render(
      <UserMessage
        input="hello"
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
      />
    );

    const [props] = MockUserMessageAttachmentTiles.mock.calls[0];
    expect(props.thumbnails).toEqual([thumbnail]);
  });

  describe('in a conversation with a single person', () => {
    const renderSinglePerson = (props: Partial<React.ComponentProps<typeof UserMessage>> = {}) => {
      jest.mocked(useHasOtherAuthors).mockReturnValue(false);
      return render(
        <UserMessage
          input="Show me the preview"
          author={{ id: 'current-user', username: 'alice', full_name: 'Alice Maria' }}
          isPendingCurrentRound={false}
          startedAt="2026-01-01T00:00:00.000Z"
          {...props}
        />
      );
    };

    it('has no avatar or header, and keeps the author for screen readers', () => {
      renderSinglePerson();

      const layout = screen.getByTestId('agentBuilderUserMessageLayout');
      const author = screen.getByText('Alice Maria');

      expect(screen.queryByTestId('agentBuilderUserMessageAvatar')).not.toBeInTheDocument();
      expect(layout.firstElementChild).toBe(author);
      expect(layout.firstElementChild).not.toBe(
        screen.getByTestId('agentBuilderUserMessageContent')
      );
    });

    it('keeps a header with the origin only for a message from another system', () => {
      renderSinglePerson({ origin: { type: ConversationOriginType.Slack } });

      expect(screen.getByText('via Slack')).toBeInTheDocument();
      // The name stays for screen readers only; the visible header has the origin.
      expect(screen.getByText('Alice Maria')).toBeInTheDocument();
      expect(screen.queryByTestId('agentBuilderUserMessageAvatar')).not.toBeInTheDocument();
    });
  });
});

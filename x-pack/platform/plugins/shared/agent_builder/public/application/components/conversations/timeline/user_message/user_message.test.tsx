/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import { useCurrentUser } from '../../../../hooks/use_current_user';
import { useUserProfiles } from '../../../../hooks/use_user_profiles';
import { UserMessage } from './user_message';
import { ResponseActions } from '../response/response_actions';
import { UserMessageImages } from './user_message_images';
import { useUserMessageThumbnails } from './use_user_message_thumbnails';
import type { UserMessageThumbnail } from './use_user_message_thumbnails';

jest.mock('../../../../hooks/use_current_user', () => ({
  useCurrentUser: jest.fn(),
}));

jest.mock('../../../../hooks/use_user_profiles', () => ({
  useUserProfiles: jest.fn(),
}));

jest.mock('../response/response_actions', () => ({
  ResponseActions: jest.fn(() => <div data-test-subj="agentBuilderUserMessageActions" />),
}));

const mockAttachmentReferences = jest.fn(
  (_props: {
    attachmentRefs?: Array<{ attachment_id: string; version: number }>;
    excludeTypes?: string[];
  }) => <div data-test-subj="agentBuilderUserMessageAttachments" />
);
jest.mock('../attachments/attachment_references', () => ({
  AttachmentReferences: (props: {
    attachmentRefs?: Array<{ attachment_id: string; version: number }>;
    excludeTypes?: string[];
  }) => mockAttachmentReferences(props),
}));

jest.mock('../../../../context/conversation/conversation_context', () => ({
  useConversationContext: jest.fn(() => ({ isEmbeddedContext: false })),
}));

jest.mock('./user_message_images', () => ({
  UserMessageImages: jest.fn(() => <div data-test-subj="agentBuilderUserMessageImages" />),
}));

jest.mock('./use_user_message_thumbnails');

const mockUseCurrentUser = jest.mocked(useCurrentUser);
const mockUseUserMessageThumbnails = jest.mocked(useUserMessageThumbnails);
const mockUseUserProfiles = jest.mocked(useUserProfiles);
const MockResponseActions = jest.mocked(ResponseActions);
const MockUserMessageImages = jest.mocked(UserMessageImages);

const thumbnail: UserMessageThumbnail = {
  key: 'img1-v1',
  attachmentId: 'img1',
  thumbnailUrl: 'data:image/png;base64,abc',
  label: 'photo.png',
  name: 'photo.png',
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
    MockResponseActions.mockClear();
    MockUserMessageImages.mockClear();
    mockUseUserMessageThumbnails.mockReturnValue([]);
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

  it('renders the avatar beside the authored input content', () => {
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

    expect(screen.getByText('AM')).toBeInTheDocument();
    expect(content).toContainElement(screen.getByText('Alice Maria'));
    expect(content).toContainElement(screen.getByText('Show me the preview'));
    expect(content).toContainElement(screen.getByTestId('agentBuilderUserMessageAttachments'));
    expect(content).toContainElement(screen.getByTestId('agentBuilderUserMessageActions'));
    expect(layout.firstElementChild).toBe(avatar);
    expect(avatar.nextElementSibling).toBe(content);
  });

  it('renders UserMessageImages inside the panel when attachments are present', () => {
    render(
      <UserMessage
        input="Show me the preview"
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
        attachmentRefs={[{ attachment_id: 'img1', version: 1 }]}
      />
    );

    expect(screen.getByTestId('agentBuilderUserMessageImages')).toBeInTheDocument();
  });

  it('passes hoveredImageName=null initially to UserMessageImages', () => {
    render(
      <UserMessage
        input="hello"
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
        attachmentRefs={[{ attachment_id: 'img1', version: 1 }]}
      />
    );

    const [props] = MockUserMessageImages.mock.calls[0];
    expect(props.hoveredImageName).toBeNull();
  });

  describe('text file attachments', () => {
    const fileAttachment: VersionedAttachment = {
      id: 'file-1',
      type: AttachmentType.textFile,
      versions: [
        {
          version: 1,
          data: { file_id: 'blob-1', name: 'rules.json', mime_type: 'application/json', size: 42 },
          created_at: '2026-01-01T00:00:00.000Z',
          content_hash: 'x',
        },
      ],
      current_version: 1,
      active: true,
      description: 'rules.json',
    };

    beforeEach(() => {
      mockAttachmentReferences.mockClear();
    });

    it('should list an attached file under the user message', () => {
      render(
        <UserMessage
          input="here is my export"
          isPendingCurrentRound={false}
          startedAt="2026-01-01T00:00:00.000Z"
          attachmentRefs={[{ attachment_id: 'file-1', version: 1 }]}
          conversationAttachments={[fileAttachment]}
        />
      );

      expect(mockAttachmentReferences).toHaveBeenCalledWith(
        expect.objectContaining({
          attachmentRefs: [{ attachment_id: 'file-1', version: 1 }],
          conversationAttachments: [fileAttachment],
        })
      );
      // images render as thumbnails above the text; files must not be excluded from the list
      const [{ excludeTypes }] = mockAttachmentReferences.mock.calls[0];
      expect(excludeTypes).toEqual([AttachmentType.image]);
    });

    it('should not render an attached file as a thumbnail', () => {
      render(
        <UserMessage
          input="here is my export"
          isPendingCurrentRound={false}
          startedAt="2026-01-01T00:00:00.000Z"
          attachmentRefs={[{ attachment_id: 'file-1', version: 1 }]}
          conversationAttachments={[fileAttachment]}
        />
      );

      // useUserMessageThumbnails only resolves image attachments, so no thumbnail surfaces
      expect(mockUseUserMessageThumbnails).toHaveBeenCalledWith(
        expect.objectContaining({ attachmentRefs: [{ attachment_id: 'file-1', version: 1 }] })
      );
      expect(MockUserMessageImages.mock.calls[0][0].thumbnails ?? []).toEqual([]);
    });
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
      expect(screen.queryByTestId('agentBuilderUserMessageImages')).not.toBeInTheDocument();
      expect(screen.queryByTestId('agentBuilderUserMessageActions')).not.toBeInTheDocument();
    });

    it('still renders the avatar, the author header and the attachments', () => {
      renderMessage('');

      expect(screen.getByTestId('agentBuilderUserMessageAvatar')).toBeInTheDocument();
      expect(screen.getByTestId('agentBuilderUserMessageAttachments')).toBeInTheDocument();
    });

    it('keeps the bubble with the images when there are image thumbnails', () => {
      mockUseUserMessageThumbnails.mockReturnValue([thumbnail]);

      renderMessage('');

      expect(screen.getByLabelText('User input')).toBeInTheDocument();
      expect(screen.getByTestId('agentBuilderUserMessageImages')).toBeInTheDocument();
      expect(screen.queryByTestId('agentBuilderUserMessageActions')).not.toBeInTheDocument();
    });
  });

  it('passes the thumbnails to UserMessageImages', () => {
    mockUseUserMessageThumbnails.mockReturnValue([thumbnail]);

    render(
      <UserMessage
        input="hello"
        isPendingCurrentRound={false}
        startedAt="2026-01-01T00:00:00.000Z"
      />
    );

    const [props] = MockUserMessageImages.mock.calls[0];
    expect(props.thumbnails).toEqual([thumbnail]);
  });
});

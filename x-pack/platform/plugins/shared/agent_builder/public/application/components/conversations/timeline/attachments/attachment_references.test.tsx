/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render as rtlRender, screen } from '@testing-library/react';
import { EuiThemeProvider } from '@elastic/eui';
import type {
  VersionedAttachment,
  Attachment,
  AttachmentVersionRef,
} from '@kbn/agent-builder-common/attachments';
import {
  ATTACHMENT_REF_ACTOR,
  ATTACHMENT_REF_OPERATION,
  AttachmentType,
} from '@kbn/agent-builder-common/attachments';
import { AttachmentReferences } from './attachment_references';

// The pill styles read the theme from Emotion context, so renders need a provider.
const render = (ui: React.ReactElement) => rtlRender(<EuiThemeProvider>{ui}</EuiThemeProvider>);

const mockGetAttachmentUiDefinition = jest.fn();
jest.mock('../../../../hooks/use_agent_builder_service', () => ({
  useAgentBuilderServices: () => ({
    attachmentsService: { getAttachmentUiDefinition: mockGetAttachmentUiDefinition },
  }),
}));

const makeVersioned = (
  id: string,
  description?: string,
  group_id?: string
): VersionedAttachment => ({
  id,
  type: 'text',
  versions: [{ version: 1, data: {}, created_at: '2024-01-01T00:00:00Z', content_hash: 'x' }],
  current_version: 1,
  active: true,
  ...(description !== undefined ? { description } : {}),
  ...(group_id !== undefined ? { group_id } : {}),
});

const makeRef = (
  id: string,
  actor: (typeof ATTACHMENT_REF_ACTOR)[keyof typeof ATTACHMENT_REF_ACTOR] = ATTACHMENT_REF_ACTOR.user,
  operation?: (typeof ATTACHMENT_REF_OPERATION)[keyof typeof ATTACHMENT_REF_OPERATION]
): AttachmentVersionRef => ({
  attachment_id: id,
  version: 1,
  actor,
  operation,
});

const makeFallback = (id: string, description?: string, groupId?: string): Attachment => ({
  id,
  type: 'text',
  data: {},
  ...(description !== undefined ? { description } : {}),
  ...(groupId !== undefined ? { groupId } : {}),
});

describe('AttachmentReferences', () => {
  beforeEach(() => {
    mockGetAttachmentUiDefinition.mockReset();
    mockGetAttachmentUiDefinition.mockReturnValue(undefined);
  });

  it('renders nothing when there are no refs or attachments', () => {
    const { container } = render(<AttachmentReferences />);
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing when refs are empty', () => {
    const { container } = render(
      <AttachmentReferences
        attachmentRefs={[]}
        conversationAttachments={[makeVersioned('a', 'Label A')]}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders the "Added" heading and one pill per resolved attachment', () => {
    render(
      <AttachmentReferences
        attachmentRefs={[makeRef('a'), makeRef('b')]}
        conversationAttachments={[makeVersioned('a', 'First'), makeVersioned('b', 'Second')]}
      />
    );

    expect(screen.getByText('Added')).toBeInTheDocument();
    expect(screen.getByText('First')).toBeInTheDocument();
    expect(screen.getByText('Second')).toBeInTheDocument();
    expect(screen.getAllByTestId('agentBuilderAttachmentPill')).toHaveLength(2);
  });

  it('uses the UI definition getLabel for the pill title when available', () => {
    mockGetAttachmentUiDefinition.mockReturnValue({
      getLabel: () => 'Registry Label',
      getIcon: () => 'code',
    });

    render(
      <AttachmentReferences
        attachmentRefs={[makeRef('a')]}
        conversationAttachments={[makeVersioned('a', 'Description Label')]}
      />
    );

    expect(screen.getByText('Registry Label')).toBeInTheDocument();
    expect(screen.queryByText('Description Label')).not.toBeInTheDocument();
  });

  it('falls back to the description, then the type, when there is no UI definition', () => {
    render(
      <AttachmentReferences
        attachmentRefs={[makeRef('a'), makeRef('b')]}
        conversationAttachments={[makeVersioned('a', 'Description Label'), makeVersioned('b')]}
      />
    );

    expect(screen.getByText('Description Label')).toBeInTheDocument();
    expect(screen.getByText('text')).toBeInTheDocument();
  });

  it('renders the UI definition icon, defaulting to document when absent', () => {
    mockGetAttachmentUiDefinition
      .mockReturnValueOnce({ getLabel: () => 'With Icon', getIcon: () => 'code' })
      .mockReturnValueOnce(undefined);

    const { container } = render(
      <AttachmentReferences
        attachmentRefs={[makeRef('a'), makeRef('b')]}
        conversationAttachments={[makeVersioned('a'), makeVersioned('b', 'No Definition')]}
      />
    );

    expect(container.querySelector('[data-euiicon-type="code"]')).toBeInTheDocument();
    expect(container.querySelector('[data-euiicon-type="document"]')).toBeInTheDocument();
  });

  it('falls back to description, then type, when the referenced version cannot be resolved', () => {
    mockGetAttachmentUiDefinition.mockReturnValue({
      getLabel: () => 'Registry Label',
      getIcon: () => 'code',
    });

    render(
      <AttachmentReferences
        attachmentRefs={[
          { attachment_id: 'a', version: 2, actor: ATTACHMENT_REF_ACTOR.user },
          { attachment_id: 'b', version: 2, actor: ATTACHMENT_REF_ACTOR.user },
        ]}
        conversationAttachments={[makeVersioned('a', 'Description Label'), makeVersioned('b')]}
      />
    );

    // With description: uses description (skips getLabel since version is wrong)
    expect(screen.getByText('Description Label')).toBeInTheDocument();
    // Without description: falls back to type
    expect(screen.getByText('text')).toBeInTheDocument();
    // getLabel is never used when the version can't be resolved
    expect(screen.queryByText('Registry Label')).not.toBeInTheDocument();
  });

  it('keeps the full title in the DOM (truncation is CSS-only)', () => {
    const longTitle = 'A very long attachment title that definitely exceeds the pill width';
    render(
      <AttachmentReferences
        attachmentRefs={[makeRef('a')]}
        conversationAttachments={[makeVersioned('a', longTitle)]}
      />
    );

    expect(screen.getByText(longTitle)).toBeInTheDocument();
  });

  it('deduplicates by group_id — renders only one pill for a group', () => {
    render(
      <AttachmentReferences
        attachmentRefs={[makeRef('a1'), makeRef('a2')]}
        conversationAttachments={[
          makeVersioned('a1', '27 Alerts', 'group-1'),
          makeVersioned('a2', '27 Alerts', 'group-1'),
        ]}
      />
    );

    const pills = screen.getAllByText(/27 Alerts/);
    expect(pills).toHaveLength(1);
  });

  it('actor filter applied before group dedup — matching actor ref renders even when preceded by non-matching actor ref for the same group', () => {
    // Regression for: system ref consumed group slot before actor filter, so user ref was never rendered.
    render(
      <AttachmentReferences
        attachmentRefs={[
          makeRef('a1', ATTACHMENT_REF_ACTOR.system), // non-matching — must NOT consume slot
          makeRef('a2', ATTACHMENT_REF_ACTOR.user), // matching — must render
        ]}
        conversationAttachments={[
          makeVersioned('a1', '27 Alerts', 'group-1'),
          makeVersioned('a2', '27 Alerts', 'group-1'),
        ]}
        actorFilter={[ATTACHMENT_REF_ACTOR.user]}
      />
    );

    expect(screen.getByText(/27 Alerts/)).toBeInTheDocument();
  });

  it('renders nothing when all refs are filtered out by actorFilter', () => {
    const { container } = render(
      <AttachmentReferences
        attachmentRefs={[makeRef('a', ATTACHMENT_REF_ACTOR.system)]}
        conversationAttachments={[makeVersioned('a', 'Label')]}
        actorFilter={[ATTACHMENT_REF_ACTOR.user]}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('skips hidden attachments', () => {
    const hidden: VersionedAttachment = { ...makeVersioned('h', 'Hidden Label'), hidden: true };
    const { container } = render(
      <AttachmentReferences attachmentRefs={[makeRef('h')]} conversationAttachments={[hidden]} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('skips refs with operation=read', () => {
    const { container } = render(
      <AttachmentReferences
        attachmentRefs={[makeRef('a', ATTACHMENT_REF_ACTOR.user, ATTACHMENT_REF_OPERATION.read)]}
        conversationAttachments={[makeVersioned('a', 'Label')]}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('uses fallbackAttachments when no attachmentRefs are provided', () => {
    render(<AttachmentReferences fallbackAttachments={[makeFallback('f1', 'Fallback Label')]} />);
    expect(screen.getByText(/Fallback Label/)).toBeInTheDocument();
  });

  it('deduplicates fallback attachments by group_id', () => {
    render(
      <AttachmentReferences
        fallbackAttachments={[
          makeFallback('f1', '27 Alerts', 'group-1'),
          makeFallback('f2', '27 Alerts', 'group-1'),
        ]}
      />
    );

    const pills = screen.getAllByText(/27 Alerts/);
    expect(pills).toHaveLength(1);
  });

  describe('excludeTypes', () => {
    const makeImageVersioned = (id: string, description?: string): VersionedAttachment => ({
      id,
      type: AttachmentType.image,
      versions: [{ version: 1, data: {}, created_at: '2024-01-01T00:00:00Z', content_hash: 'x' }],
      current_version: 1,
      active: true,
      ...(description !== undefined ? { description } : {}),
    });

    it('hides image-type refs when excludeTypes includes image', () => {
      const { container } = render(
        <AttachmentReferences
          attachmentRefs={[makeRef('img1')]}
          conversationAttachments={[makeImageVersioned('img1', 'photo.png')]}
          excludeTypes={[AttachmentType.image]}
        />
      );
      expect(container.firstChild).toBeNull();
    });

    it('hides "Added" label when only image refs remain after exclusion', () => {
      const { container } = render(
        <AttachmentReferences
          attachmentRefs={[makeRef('img1')]}
          conversationAttachments={[makeImageVersioned('img1', 'photo.png')]}
          excludeTypes={[AttachmentType.image]}
        />
      );
      expect(container.firstChild).toBeNull();
      expect(screen.queryByText('Added')).not.toBeInTheDocument();
    });

    it('still renders non-image refs when excludeTypes includes image', () => {
      render(
        <AttachmentReferences
          attachmentRefs={[makeRef('img1'), makeRef('txt1')]}
          conversationAttachments={[
            makeImageVersioned('img1', 'photo.png'),
            makeVersioned('txt1', 'Text Label'),
          ]}
          excludeTypes={[AttachmentType.image]}
        />
      );
      expect(screen.getByText('Added')).toBeInTheDocument();
      expect(screen.getByText('Text Label')).toBeInTheDocument();
      expect(screen.queryByText('photo.png')).not.toBeInTheDocument();
    });

    it('renders all refs when excludeTypes is empty', () => {
      render(
        <AttachmentReferences
          attachmentRefs={[makeRef('img1'), makeRef('txt1')]}
          conversationAttachments={[
            makeImageVersioned('img1', 'photo.png'),
            makeVersioned('txt1', 'Text Label'),
          ]}
          excludeTypes={[]}
        />
      );
      expect(screen.getByText('Added')).toBeInTheDocument();
      expect(screen.getAllByTestId('agentBuilderAttachmentPill')).toHaveLength(2);
    });
  });

  describe('text file attachments', () => {
    const makeFileVersioned = (id: string, name: string): VersionedAttachment => ({
      id,
      type: AttachmentType.textFile,
      versions: [
        {
          version: 1,
          data: { file_id: `blob-${id}`, name, mime_type: 'application/json', size: 42 },
          created_at: '2024-01-01T00:00:00Z',
          content_hash: 'x',
        },
      ],
      current_version: 1,
      active: true,
      description: name,
    });

    it('should show a file icon, not a thumbnail, for an attached file', () => {
      // The text_file UI definition has no getThumbnail, so the pill renders its icon
      mockGetAttachmentUiDefinition.mockReturnValue({
        getLabel: () => 'rules.json',
        getIcon: () => 'document',
      });

      const { container } = render(
        <AttachmentReferences
          attachmentRefs={[makeRef('f1')]}
          conversationAttachments={[makeFileVersioned('f1', 'rules.json')]}
        />
      );

      expect(screen.getByText('rules.json')).toBeInTheDocument();
      expect(container.querySelector('[data-euiicon-type="document"]')).toBeInTheDocument();
      expect(container.querySelector('img')).not.toBeInTheDocument();
    });
  });
});

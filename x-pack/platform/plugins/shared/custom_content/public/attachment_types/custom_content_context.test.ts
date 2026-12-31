/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Attachment } from '@kbn/agent-builder-common/attachments';
import type {
  CUSTOM_CONTENT_CONTEXT_ATTACHMENT_TYPE,
  CustomContentContextAttachmentData,
} from '../../common/panel_context_attachment';
import { customContentContextAttachmentUiDefinition } from './custom_content_context';

type CustomContentAttachment = Attachment<
  typeof CUSTOM_CONTENT_CONTEXT_ATTACHMENT_TYPE,
  CustomContentContextAttachmentData
>;

const makeAttachment = (
  data: Partial<CustomContentContextAttachmentData> = {}
): CustomContentAttachment =>
  ({
    id: 'att-1',
    type: 'platform.custom_content.panel_context',
    data: {
      panel_template: '<p>v1</p>',
      esql_query: 'FROM logs',
      panel_title: 'My Panel',
      embeddable_id: 'panel-1',
      ...data,
    },
  }) as CustomContentAttachment;

describe('customContentContextAttachmentUiDefinition', () => {
  describe('getLabel', () => {
    it('uses the panel title', () => {
      expect(customContentContextAttachmentUiDefinition.getLabel(makeAttachment())).toBe(
        'My Panel'
      );
    });

    it('falls back to a generic label when the panel is untitled', () => {
      expect(
        customContentContextAttachmentUiDefinition.getLabel(makeAttachment({ panel_title: '' }))
      ).toBe('Custom panel');
    });
  });

  describe('rendering surface', () => {
    // Inline renders the snapshot so a version can be read in the conversation. Canvas stays
    // undefined on purpose: it is the only thing that opens the expanded flyout
    // (see `canvas_flyout.tsx`), and a panel belongs on its dashboard, not in a flyout.
    it('renders inline content but never canvas content', () => {
      expect(customContentContextAttachmentUiDefinition.renderInlineContent).toBeDefined();
      expect(customContentContextAttachmentUiDefinition.renderCanvasContent).toBeUndefined();
    });
  });
});

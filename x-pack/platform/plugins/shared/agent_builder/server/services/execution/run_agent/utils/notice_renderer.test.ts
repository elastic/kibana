/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DynamicToolDefinition } from '@kbn/agent-builder-common';
import { attachmentEventFixture, skillLoadedEventFixture } from '../../../../test_utils/timeline';
import { attachmentTypeInstructions } from '../prompts/utils/attachments';
import { formatDynamicToolsNotice } from '../prompts/utils/dynamic_tools';
import { formatAttachmentEvent } from './attachment_event_presentation';
import { createNoticeRenderer } from './notice_renderer';

const describeType = (type: string) => (type === 'text' ? 'Plain text' : undefined);
const textTypeInstructions = attachmentTypeInstructions([
  { type: 'text', description: 'Plain text' },
]);

describe('createNoticeRenderer', () => {
  it('renders nothing for no events', () => {
    expect(createNoticeRenderer({ describeType }).render([])).toBe('');
  });
});

describe('the notice of an attachment event', () => {
  const definition: DynamicToolDefinition = {
    tool_id: 'bound.tool',
    description: 'Fetch the host',
    parameters: { type: 'object', properties: {} },
  };
  const other: DynamicToolDefinition = { ...definition, tool_id: 'bound.other' };
  const event = attachmentEventFixture({ id: 'e', description: 'Web traffic' });
  const boundToolDefinitions = (e: { id: string }) => (e.id === 'e' ? [definition] : undefined);

  it('is the event block, with the instructions of its type the first time only', () => {
    const notices = createNoticeRenderer({ describeType });
    const first = attachmentEventFixture({ id: 'e1' });
    const second = attachmentEventFixture({ id: 'e2', attachmentId: 'att-2' });

    expect(notices.render([first])).toBe(
      `${formatAttachmentEvent(first)}\n\n${textTypeInstructions}`
    );
    expect(notices.render([second])).toBe(formatAttachmentEvent(second));
  });

  it('falls back to "No instructions available." for an unregistered type', () => {
    const notices = createNoticeRenderer({ describeType });

    expect(notices.render([attachmentEventFixture({ id: 'e', attachmentType: 'gone' })])).toContain(
      'No instructions available.'
    );
  });

  it('does not repeat the type instructions already given for a legacy ref', () => {
    const notices = createNoticeRenderer({ describeType });

    expect(notices.typeInstructions(['text'])).toBe(textTypeInstructions);
    expect(notices.render([attachmentEventFixture({ id: 'e' })])).not.toContain('ATTACHMENT TYPES');
  });

  it('has no type instructions when they are disabled', () => {
    const notices = createNoticeRenderer({ describeType, withTypeInstructions: false });

    expect(notices.render([event])).toBe(formatAttachmentEvent(event));
  });

  it('carries the definitions of its tools after the event block, before the type instructions', () => {
    const notices = createNoticeRenderer({ describeType, boundToolDefinitions });

    expect(notices.render([event])).toBe(
      `${formatAttachmentEvent(event)}\n${formatDynamicToolsNotice([
        definition,
      ])}\n\n${textTypeInstructions}`
    );
  });

  it('carries the definitions in the block the compaction notice uses, unescaped', () => {
    const quoted: DynamicToolDefinition = { ...definition, description: 'Fetch "the" <host>' };
    const notices = createNoticeRenderer({
      describeType,
      withTypeInstructions: false,
      boundToolDefinitions: () => [quoted, other],
    });

    const rendered = notices.render([event]);

    expect(rendered).toContain(formatDynamicToolsNotice([quoted, other]));
    expect(rendered).toContain('"description":"Fetch \\"the\\" <host>"');
  });

  it('follows each event with its own definitions', () => {
    const notices = createNoticeRenderer({
      describeType,
      withTypeInstructions: false,
      boundToolDefinitions: () => [definition],
    });
    const second = attachmentEventFixture({ id: 'e2', attachmentId: 'att-2' });

    expect(notices.render([event, second])).toBe(
      [
        formatAttachmentEvent(event),
        formatDynamicToolsNotice([definition]),
        formatAttachmentEvent(second),
        formatDynamicToolsNotice([definition]),
      ].join('\n')
    );
  });

  it('is the event block alone when the event has no tools or there is no lookup', () => {
    const without = attachmentEventFixture({ id: 'other', attachmentId: 'att-2' });

    expect(
      createNoticeRenderer({
        describeType,
        withTypeInstructions: false,
        boundToolDefinitions,
      }).render([without])
    ).toBe(formatAttachmentEvent(without));
    expect(
      createNoticeRenderer({ describeType, withTypeInstructions: false }).render([event])
    ).toBe(formatAttachmentEvent(event));
  });
});

describe('the notice of a skill load', () => {
  const definition: DynamicToolDefinition = {
    tool_id: 'skill.tool',
    description: 'Fetch the host',
    parameters: { type: 'object', properties: {} },
  };
  const loaded = skillLoadedEventFixture({ id: 'loaded', toolCallId: 'c1' });
  const boundToolDefinitions = (e: { id: string }) =>
    e.id === 'loaded' ? [definition] : undefined;

  it('is the definitions of the tools the skill makes available, with no event block', () => {
    const notices = createNoticeRenderer({ describeType, boundToolDefinitions });

    expect(notices.render([loaded])).toBe(formatDynamicToolsNotice([definition]));
  });

  it('is empty for a skill that makes no tools available', () => {
    const notices = createNoticeRenderer({ describeType, boundToolDefinitions: () => undefined });

    expect(notices.render([loaded])).toBe('');
  });

  it('is empty without a lookup', () => {
    expect(createNoticeRenderer({ describeType }).render([loaded])).toBe('');
  });

  it('gives no attachment type instructions', () => {
    const notices = createNoticeRenderer({ describeType, boundToolDefinitions });

    expect(notices.render([loaded])).not.toContain('ATTACHMENT TYPES');
    // the instructions of the type are still to give: the skill load gave none
    expect(notices.typeInstructions(['text'])).toBe(textTypeInstructions);
  });
});

describe('the notices of a skill load and an attachment event together', () => {
  const definition: DynamicToolDefinition = {
    tool_id: 'skill.tool',
    description: 'Fetch the host',
    parameters: { type: 'object', properties: {} },
  };
  const loaded = skillLoadedEventFixture({ id: 'loaded', toolCallId: 'c1' });
  const added = attachmentEventFixture({ id: 'added', toolCallId: 'c1' });
  const boundToolDefinitions = (e: { id: string }) =>
    e.id === 'loaded' ? [definition] : undefined;

  it('are rendered in the order of the events, each with its own definitions', () => {
    const notices = createNoticeRenderer({
      describeType,
      withTypeInstructions: false,
      boundToolDefinitions,
    });

    expect(notices.render([added, loaded])).toBe(
      [formatAttachmentEvent(added), formatDynamicToolsNotice([definition])].join('\n')
    );
    expect(notices.render([loaded, added])).toBe(
      [formatDynamicToolsNotice([definition]), formatAttachmentEvent(added)].join('\n')
    );
  });

  it('give the type instructions of the attachment event only, after every block', () => {
    const notices = createNoticeRenderer({ describeType, boundToolDefinitions });

    expect(notices.render([added, loaded])).toBe(
      `${formatAttachmentEvent(added)}\n${formatDynamicToolsNotice([
        definition,
      ])}\n\n${textTypeInstructions}`
    );
  });

  it('leave out a skill load without tools', () => {
    const notices = createNoticeRenderer({ describeType, withTypeInstructions: false });

    expect(notices.render([loaded, added])).toBe(formatAttachmentEvent(added));
  });
});

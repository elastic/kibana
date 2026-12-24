/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPrepareTranslation, getUnsupportedActionReasons } from './prepare_translation';

const prepare = getPrepareTranslation({});
const stored = (story: object) => ({
  id: 'ingest-id',
  vendor: 'tines' as const,
  title: (story as { name: string }).name,
  format: 'json' as const,
  data: JSON.stringify(story),
});
const webhook = { type: 'Agents::WebhookAgent', name: 'Receive alert', guid: 'a1', options: {} };
const callMisp = {
  type: 'Agents::SendToStoryAgent',
  name: 'Query MISP',
  guid: 'a2',
  options: { story: '{{ .STORY.elastic_test.misp_query }}' },
};
// Real exports' send_to_stories entries have no `slug` key (alert-testing.json, spam-analysis.json)
const parent = {
  name: 'Alert testing',
  guid: 'p1',
  agents: [webhook, callMisp],
  links: [{ source: 0, receiver: 1 }],
  send_to_stories: [{ name: 'MISP query', guid: 'c1', agents: [webhook], links: [] }],
};

describe('prepareTranslation', () => {
  it('should add callee instructions only when the original workflow can be called from another story', async () => {
    const callee = await prepare({
      original_workflow: stored({
        name: 'MISP query',
        agents: [webhook],
        links: [],
        send_to_story_enabled: true,
      }),
    });
    const caller = await prepare({ original_workflow: stored(parent) });
    expect(
      [callee, caller].map((o) =>
        o.translation_context?.additional_instructions.includes('# Callee story')
      )
    ).toEqual([true, false]);
  });

  it.each([
    ['an empty default form', { form: { name: 'Form', fields: [] } }, false],
    [
      'a form with fields',
      { form: { name: 'Form', fields: [{ name: 'ip', type: 'SHORT_TEXT' }] } },
      true,
    ],
    ['a populated second page', { pages: [{}, { fields: [{ name: 'ip' }] }] }, true],
    [
      'fields only on a child story',
      { send_to_stories: [{ ...parent.send_to_stories[0], form: { fields: [{ name: 'ip' }] } }] },
      false,
    ],
  ])('should scope page instructions to the story for %s', async (_case, extra, expected) => {
    const { translation_context: translationContext } = await prepare({
      original_workflow: stored({ ...parent, ...extra }),
    });
    expect(translationContext?.additional_instructions.includes('# Pages and forms')).toBe(
      expected
    );
  });

  it('should not send embedded sub-stories to the generator, since each is translated as its own workflow', async () => {
    const { translation_context: translationContext } = await prepare({
      original_workflow: stored(parent),
    });
    expect(translationContext?.additional_context).not.toContain('"send_to_stories"');
  });

  it('should preserve credential references while omitting diagram metadata from both prompts', async () => {
    const headers = { Authorization: 'Bearer <<CREDENTIAL.okta>>' };
    const result = await prepare({
      original_workflow: stored({
        ...parent,
        diagram_layout: 'layout',
        agents: [{ ...webhook, options: { headers }, diagram_notes: 'notes' }, callMisp],
      }),
    });
    expect(JSON.parse(result.sanitized_original_workflow)).toEqual({
      name: parent.name,
      guid: parent.guid,
      links: parent.links,
      agents: [{ ...webhook, options: { headers } }, callMisp],
    });
    expect(result.translation_context?.additional_context).toContain(
      result.sanitized_original_workflow
    );
  });

  it('should not build a prompt when the original workflow has an unsupported action', async () => {
    const output = await prepare({
      original_workflow: stored({
        ...parent,
        agents: [webhook, { type: 'Agents::RunScriptAgent', name: 'Script', guid: 'x' }],
      }),
    });
    expect([output.unsupported_reasons.length, 'translation_context' in output]).toEqual([
      1,
      false,
    ]);
  });

  it('should reject data that is not a Tines story export', async () => {
    await expect(
      prepare({ original_workflow: { ...stored(parent), data: '{"name":"x","agents":[]}' } })
    ).rejects.toThrow();
  });
});

describe('getUnsupportedActionReasons', () => {
  const reasonsFor = (agent: object) =>
    getUnsupportedActionReasons({
      name: 'S',
      agents: [webhook, agent],
      links: [{ source: 0, receiver: 1 }],
    } as never);

  it.each([
    [
      'Receive Email',
      { type: 'Agents::IMAPAgent', name: 'Inbox', guid: 'x' },
      'Action "Inbox" (Receive Email) is not supported: workflows have no email trigger.',
    ],
    [
      'Run Script',
      { type: 'Agents::RunScriptAgent', name: 'Script', guid: 'x' },
      'Action "Script" (Run Script) is not supported: workflows have no code execution.',
    ],
    [
      'an automatic Event Transform',
      {
        type: 'Agents::EventTransformationAgent',
        name: 'Auto',
        guid: 'x',
        options: { mode: 'automatic' },
      },
      'Action "Auto" (Event Transform: automatic) is not supported: workflows have no script step.',
    ],
    [
      'an Event Transform in "Automatic" mode',
      {
        type: 'Agents::EventTransformationAgent',
        name: 'Auto',
        guid: 'x',
        options: { mode: 'Automatic' },
      },
      'Action "Auto" (Event Transform: automatic) is not supported: workflows have no script step.',
    ],
  ])(
    'should mark the original workflow untranslatable before translation when it has %s',
    (_name, agent, reason) => {
      expect(reasonsFor(agent)).toEqual([reason]);
    }
  );

  it('should ignore an unsupported action that is disabled', () => {
    expect(
      reasonsFor({ type: 'Agents::RunScriptAgent', name: 'Script', guid: 'x', disabled: true })
    ).toEqual([]);
  });
});

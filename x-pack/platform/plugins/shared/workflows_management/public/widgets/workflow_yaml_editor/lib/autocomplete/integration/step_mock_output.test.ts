/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { createMockWorkflowContextRegistry } from '../../../../../../common/lib/create_workflow_context_registry.mock';
import { stepSchemas } from '../../../../../../common/step_schemas';
import { getFakeAutocompleteContextParams } from '../context/build_autocomplete_context.test';
import { getCompletionItemProvider } from '../get_completion_item_provider';

const emptyRegistry = createMockWorkflowContextRegistry();

jest.spyOn(stepSchemas, 'getAllConnectorsMapCache').mockReturnValue(
  new Map([
    [
      'elasticsearch.search',
      {
        outputSchema: z.object({
          took: z.number(),
          hits: z.object({ total: z.number(), hits: z.array(z.unknown()) }),
        }),
      },
    ],
  ]) as unknown as ReturnType<typeof stepSchemas.getAllConnectorsMapCache>
);

async function getSuggestionLabels(yamlContent: string): Promise<string[]> {
  const params = getFakeAutocompleteContextParams(yamlContent);
  const completionProvider = getCompletionItemProvider(emptyRegistry, () => params.editorState);
  const result = await completionProvider.provideCompletionItems(
    params.model,
    params.position,
    params.completionContext,
    { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => {} }) }
  );
  return (result?.suggestions ?? []).map(({ label }) => label as string);
}

const STEP = `
steps:
  - name: search
    type: elasticsearch.search
    with:
      index: logs
    mock:
      output:`;

describe('getCompletionItemProvider - step mock output', () => {
  it('suggests output keys on a blank line under output', async () => {
    const labels = await getSuggestionLabels(`${STEP}
        |<-`);

    expect(labels).toEqual(expect.arrayContaining(['hits', 'took']));
  });

  it('suggests missing output keys on a blank line after an existing key', async () => {
    const labels = await getSuggestionLabels(`${STEP}
        took: 1
        |<-`);

    expect(labels).toContain('hits');
    expect(labels).not.toContain('took');
  });

  it('suggests missing output keys while typing a key after an existing key', async () => {
    const labels = await getSuggestionLabels(`${STEP}
        took: 1
        hi|<-`);

    expect(labels).toContain('hits');
    expect(labels).not.toContain('took');
  });

  it('does not suggest an existing key when retyping it', async () => {
    const labels = await getSuggestionLabels(`${STEP}
        took: 1
        took|<-`);

    expect(labels).toContain('hits');
    expect(labels).not.toContain('took');
  });

  it('suggests nested keys on a blank line under a nested key', async () => {
    const labels = await getSuggestionLabels(`${STEP}
        hits:
          |<-`);

    expect(labels).toEqual(expect.arrayContaining(['hits', 'total']));
    expect(labels).not.toContain('took');
  });

  it('suggests output keys of a nested step followed by a sibling step', async () => {
    const labels = await getSuggestionLabels(`
steps:
  - name: check
    type: if
    condition: true
    steps:
      - name: search
        type: elasticsearch.search
        with:
          index: logs
        mock:
          output:
            |<-
      - name: after
        type: elasticsearch.search
        with:
          index: logs`);

    expect(labels).toEqual(expect.arrayContaining(['hits', 'took']));
  });

  it('does not suggest output keys on a blank line in a section after steps', async () => {
    const labels = await getSuggestionLabels(`${STEP}
        took: 1
triggers:
  - type: manual
    inputs:
      properties:
        |<-`);

    expect(labels).not.toContain('hits');
  });

  it('does not suggest output keys for a mock.output nested in step input', async () => {
    const labels = await getSuggestionLabels(`
steps:
  - name: search
    type: elasticsearch.search
    with:
      body:
        mock:
          output:
            took: 1
            hi|<-`);

    expect(labels).not.toContain('hits');
  });

  it('does not suggest output keys on a blank line outside output', async () => {
    const labels = await getSuggestionLabels(`${STEP}
        took: 1
    |<-`);

    expect(labels).not.toContain('hits');
  });
});

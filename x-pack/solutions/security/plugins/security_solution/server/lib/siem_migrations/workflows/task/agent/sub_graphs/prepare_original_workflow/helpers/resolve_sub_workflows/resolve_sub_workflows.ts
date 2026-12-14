/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toSlugIdentifier } from '@kbn/std';
import { uniqBy } from 'lodash';
import { TinesStoryExport } from '../../../../../../../../../../common/siem_migrations/model/vendor/workflows/tines.gen';
import type { OriginalWorkflow } from '../../../../../../../../../../common/siem_migrations/model/workflow_migration.gen';
import { MAX_ES_SEARCH_SIZE } from '../../../../../../../common/data/constants';
import type { NodeHelperCreator } from '../../../../../../../common/task/agent/helpers/types';
import type { WorkflowMigrationsDataClient } from '../../../../../../data/workflow_migrations_data_client';
import { getStableWorkflowId } from '../../../../../../util/stable_workflow_id';
import type { SubWorkflowReference } from '../../../../types';

const SEND_TO_STORY_TYPE = /sendtostory/i;
/**
 * The three call forms seen in real exports (~/projects/tines-research corpus):
 * `{{ .STORY.<team>.<slug> }}`, `<<STORY.<slug>>>`, and `{% story <Story Name> %}`.
 */
const STORY_PATH_REFERENCE = /\bSTORY\.(?:[A-Za-z0-9_-]+\.)?([A-Za-z0-9_-]+)/;
const STORY_TAG_REFERENCE = /\{%\s*story\s+(.+?)\s*%\}/;
/** Tines story slug: `MISP query` → `misp_query`. toSlugIdentifier throws above 1000 characters. */
const tinesSlug = (name: string) => toSlugIdentifier(name.slice(0, 1000)).replace(/-/g, '_');

interface StoryCall {
  action: string;
  /** The story name from a Liquid tag, or the Tines slug from a STORY path. */
  reference: string;
  matches: (title: string) => boolean;
  /** Narrows the migration's original workflows to candidates for this call. */
  query: object;
}

/**
 * The names of the exported story itself and of every embedded sub-story, nested ones included
 * (#309800's parser walks them depth-first). Real exports' `send_to_stories` entries carry `name` but no `slug`.
 */
const extractExportedStoryNames = (story: unknown): string[] => {
  const { name, send_to_stories: children } = (story ?? {}) as {
    name?: unknown;
    send_to_stories?: unknown;
  };
  return [
    ...(typeof name === 'string' ? [name] : []),
    ...(Array.isArray(children) ? children.flatMap(extractExportedStoryNames) : []),
  ];
};

const readStoryCalls = (story: TinesStoryExport): StoryCall[] =>
  story.agents.flatMap((agent): StoryCall[] => {
    if (agent.disabled || !SEND_TO_STORY_TYPE.test(agent.type)) return [];
    const value = (agent.options as { story?: unknown } | undefined)?.story;
    if (typeof value !== 'string') return [];
    const name = STORY_TAG_REFERENCE.exec(value)?.[1];
    if (name) {
      return [
        {
          action: agent.name,
          reference: name,
          matches: (title) => title === name,
          query: { term: { 'original_workflow.title.keyword': name } },
        },
      ];
    }
    const slug = STORY_PATH_REFERENCE.exec(value)?.[1];
    // A slug can't be turned back into a title: match its words, then compare slugs in code.
    return slug
      ? [
          {
            action: agent.name,
            reference: slug,
            matches: (title) => tinesSlug(title) === slug,
            query: {
              match: {
                'original_workflow.title': { query: slug.replace(/_/g, ' '), operator: 'and' },
              },
            },
          },
        ]
      : [];
  });

export interface GetResolveSubWorkflowsParams {
  dataClient: WorkflowMigrationsDataClient;
  migrationId: string;
  spaceId: string;
}
export interface ResolveSubWorkflowsInput {
  original_workflow: OriginalWorkflow;
}
export interface ResolveSubWorkflowsOutput {
  sub_workflows: SubWorkflowReference[];
  unsupported_reasons: string[];
}

export const getResolveSubWorkflows: NodeHelperCreator<
  GetResolveSubWorkflowsParams,
  ResolveSubWorkflowsInput,
  ResolveSubWorkflowsOutput
> = ({ dataClient, migrationId, spaceId }) => {
  return async ({ original_workflow }) => {
    const story = TinesStoryExport.parse(JSON.parse(original_workflow.data));
    const calls = readStoryCalls(story);
    if (calls.length === 0) {
      return { sub_workflows: [], unsupported_reasons: [] };
    }
    const exportedNames = extractExportedStoryNames(story);
    const unresolved = calls.filter((call) => !exportedNames.some(call.matches));
    // Search the migration only for calls the export itself doesn't answer.
    const { data } = unresolved.length
      ? await dataClient.items.getByQuery(migrationId, {
          queryDSL: {
            bool: { should: unresolved.map(({ query }) => query), minimum_should_match: 1 },
          },
          size: MAX_ES_SEARCH_SIZE,
        })
      : { data: [] };
    const titles = [...exportedNames, ...data.map((item) => item.original_workflow.title)];
    const subWorkflows: SubWorkflowReference[] = [];
    const unsupportedReasons: string[] = [];
    for (const call of calls) {
      const name = titles.find(call.matches);
      if (name) {
        subWorkflows.push({
          action: call.action,
          name,
          workflow_id: getStableWorkflowId({
            vendor: original_workflow.vendor,
            spaceId,
            storyName: name,
          }),
        });
      } else {
        unsupportedReasons.push(
          `Sub-story "${call.reference}" is called by "${call.action}" but is neither in the export nor in this migration. Upload it with the parent story.`
        );
      }
    }
    return { sub_workflows: subWorkflows, unsupported_reasons: unsupportedReasons };
  };
};

/** The "Sub-stories" section of the generator context (Tines wording), one line per called story. */
export const formatSubWorkflows = (subWorkflows: SubWorkflowReference[]): string =>
  subWorkflows.length === 0
    ? ''
    : [
        '## Sub-stories',
        ...uniqBy(subWorkflows, 'name').map(
          ({ name, workflow_id: workflowId }) =>
            `- "${name}" → workflow.execute with workflow-id: ${workflowId}`
        ),
      ].join('\n');

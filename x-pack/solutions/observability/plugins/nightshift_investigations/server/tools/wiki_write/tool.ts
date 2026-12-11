/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { KibanaRequest } from '@kbn/core/server';
import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { createErrorResult } from '@kbn/agent-builder-server';
import {
  MAX_WIKI_EVIDENCE,
  WIKI_ENTITY_TYPES,
  type WikiEntityType,
  type WikiEvidence,
} from '../../../common/wiki';
import { agentFromRunContext, conversationLearnedIn } from '../../lib/conversation_learned_in';
import { teamSlug } from '../../../common/ownership';
import type { OwnershipClient } from '../../ownership/ownership_client';
import { toWikiPageId, type WikiPageStore } from '../../wiki/page_store';

export const WIKI_WRITE_TOOL_ID = 'platform.nightshift.wiki.write';

const MAX_SLUG = 80;
const MAX_TITLE = 200;
const MAX_DESCRIPTION = 4_096;
const MAX_CONTENT = 100_000;

const wikiWriteSchema = lazySchema(() =>
  z.object({
    entity_type: z
      .enum(WIKI_ENTITY_TYPES)
      .describe(
        'What kind of page: team, service, postmortem, runbook, topic, alert, and the other wiki types.'
      ),
    slug: z
      .string()
      .min(1)
      .max(MAX_SLUG)
      .describe('Stable kebab-case id for the page (e.g. checkout, rootly-incident-12).'),
    title: z.string().min(1).max(MAX_TITLE).describe('Page title people read.'),
    description: z
      .string()
      .max(MAX_DESCRIPTION)
      .optional()
      .describe('One-line summary shown in lists and the knowledge graph.'),
    content: z
      .string()
      .min(1)
      .max(MAX_CONTENT)
      .describe('Markdown body. Use the section headings for that entity type.'),
    sources: z
      .array(z.string().min(1).max(100))
      .max(10)
      .optional()
      .describe(
        'Connector ids or system names this was read from (github, pagerduty, a connector name). Never "investigation" or your own name.'
      ),
    evidence: z
      .array(
        z.object({
          source: z
            .string()
            .min(1)
            .max(100)
            .describe('Connector id or system name, same rules as sources.'),
          label: z
            .string()
            .max(200)
            .optional()
            .describe('What was read (e.g. "PagerDuty service").'),
          url: z.string().max(2000).optional().describe('https link to the exact page or file.'),
        })
      )
      .max(MAX_WIKI_EVIDENCE)
      .optional()
      .describe('What you read to write the page; kept on the page for Evidence.'),
    owned_services: z
      .array(z.string().min(1).max(200))
      .max(500)
      .optional()
      .describe(
        'Team pages only, required: every service the page says the team owns (an empty list if it names none). Each must already be reported with ownership.report (entity service, field owner, value this team) or the page is refused.'
      ),
  })
);

/**
 * Lets a Nightshift agent create or update a wiki page with sources and evidence, the same way
 * source scans write pages. Ownership suggestions still go through ownership.report.
 */
export const createWikiWriteTool = ({
  getWikiPageStore,
  isWikiEnabled,
  getOwnership,
}: {
  getWikiPageStore: (request: KibanaRequest) => WikiPageStore | undefined;
  isWikiEnabled: () => boolean;
  /** Checks a team page's owned services were reported; without it nothing is checked. */
  getOwnership?: () => OwnershipClient | undefined;
}): BuiltinToolDefinition<typeof wikiWriteSchema> => ({
  id: WIKI_WRITE_TOOL_ID,
  type: ToolType.builtin,
  description: `Create or update a Nightshift wiki page from what you read in a source. Use it after you find ownership, incident or process facts the wiki should keep. Always pass sources (connector / system) and evidence with a link when the system has one. For team or service ownership fields (owner, slack, email), also call ownership.report so they show as suggestions on Teams / Services — this tool writes the wiki page itself. Team pages must list owned_services, and each must already be reported with ownership.report or the page is refused. Do not invent facts; quote what you read.`,
  tags: ['investigation', 'wiki'],
  schema: wikiWriteSchema,
  annotations: {
    title: 'Write a wiki page',
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  excludeFromMcp: true,
  handler: async (
    {
      entity_type: entityType,
      slug,
      title,
      description,
      content,
      sources,
      evidence,
      owned_services: ownedServices,
    },
    context
  ) => {
    if (!isWikiEnabled()) {
      return {
        results: [
          createErrorResult({ message: 'The wiki is not enabled in this space.', metadata: {} }),
        ],
      };
    }
    // A team page may only say a team owns a service once that is a suggestion a person can
    // accept: otherwise the findings sit in the wiki and never reach the team's Suggestions.
    const ownership = entityType === 'team' ? getOwnership?.() : undefined;
    if (ownership) {
      if (ownedServices === undefined) {
        return {
          results: [
            createErrorResult({
              message:
                'A team page needs owned_services: every service the page says the team owns (an empty list if none). Report each with ownership.report (entity service, field owner, value the team) first. Nothing was written.',
              metadata: { slug },
            }),
          ],
        };
      }
      const team = teamSlug(slug);
      const unreported: string[] = [];
      for (const name of [...new Set(ownedServices.map((n) => n.trim()).filter(Boolean))]) {
        const { owners } = await ownership.ownersOf(context.request, name);
        if (!owners.some((owner) => teamSlug(owner.team) === team)) {
          unreported.push(name);
        }
      }
      if (unreported.length > 0) {
        return {
          results: [
            createErrorResult({
              message: `These services are not yet suggested against the team: ${unreported.join(
                ', '
              )}. Call ownership.report for each (entity service, field owner, value this team, with evidence_source, url and evidence), then write the page again. Nothing was written.`,
              metadata: { slug, unreported },
            }),
          ],
        };
      }
    }
    const store = getWikiPageStore(context.request);
    if (!store) {
      return {
        results: [createErrorResult({ message: 'Wiki pages are not available.', metadata: {} })],
      };
    }
    const agent = agentFromRunContext(context.runContext?.stack);
    const learnedIn = agent?.conversationId
      ? conversationLearnedIn({ agentId: agent.agentId, conversationId: agent.conversationId })
      : undefined;
    const evidenceRows: WikiEvidence[] | undefined = evidence?.map((entry) => ({
      source: entry.source,
      ...(entry.label ? { label: entry.label } : {}),
      ...(entry.url ? { url: entry.url } : {}),
    }));
    try {
      await store.pruneDuplicates();
      const id = toWikiPageId(entityType as WikiEntityType, slug);
      const existing = await store.get(id);
      const page = existing
        ? await store.upsert({
            entityType: entityType as WikiEntityType,
            slug,
            title,
            description,
            content,
            status: existing.status === 'archived' ? 'tentative' : existing.status,
            version: existing.version,
            ...(sources?.length ? { sources } : {}),
            ...(evidenceRows?.length ? { evidence: evidenceRows } : {}),
            ...(learnedIn ? { learnedIn } : {}),
            ...(agent?.conversationId ? { conversationId: agent.conversationId } : {}),
          })
        : await store.create({
            entityType: entityType as WikiEntityType,
            slug,
            title,
            description,
            content,
            status: 'tentative',
            ...(sources?.length ? { sources } : {}),
            ...(evidenceRows?.length ? { evidence: evidenceRows } : {}),
            ...(learnedIn ? { learnedIn } : {}),
            ...(agent?.conversationId ? { conversationId: agent.conversationId } : {}),
          });
      if (!page) {
        return {
          results: [
            createErrorResult({
              message: `Could not write wiki page ${id}.`,
              metadata: { id },
            }),
          ],
        };
      }
      return {
        results: [
          {
            type: ToolResultType.other,
            data: {
              change: existing ? 'updated' : 'created',
              id: page.id,
              title: page.title,
              entity_type: page.entity_type,
              status: page.status,
            },
          },
        ],
      };
    } catch (error) {
      return {
        results: [
          createErrorResult({
            message: error instanceof Error ? error.message : 'Could not write the wiki page.',
            metadata: { slug, entity_type: entityType },
          }),
        ],
      };
    }
  },
});

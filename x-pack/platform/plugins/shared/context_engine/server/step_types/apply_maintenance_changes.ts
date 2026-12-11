/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import { conflictSettingsOf } from '../../common/dreaming';
import {
  applyMaintenanceChangesStepCommonDefinition,
  type ApplyMaintenanceChangesOutput,
  type MaintenanceChangeSet,
} from '../../common/step_types/apply_maintenance_changes';
import { isKiDeleted } from '../ai_indices/ki_revision';
import type { ApplyContext, PlannedWrite } from '../dreaming/apply';
import type { DreamedKi } from '../dreaming/dreamed_ki';
import { applyMaintenanceGroups, emptyApplyResult } from '../maintenance/apply_maintenance';
import { audienceOf } from '../maintenance/gather';
import { readLinks } from '../maintenance/links';
import { parseMaintenanceChanges } from '../maintenance/parse_changes';
import { createMaintenanceReader } from '../maintenance/reader';
import {
  resolveMaintenanceChanges,
  splitByPlanned,
  withoutRepeats,
  type MaintenanceGroup,
} from '../maintenance/resolve_changes';
import { proposeReviewItems } from '../maintenance/review_proposals';
import type { ProposalsProvider } from '../proposals/provider';
import { resolveDreamingAiIndex } from './gather_maintenance';
import type { DreamingKiStepDependencies, DreamingStepDependencies } from './helpers';
import {
  assertDreamingAvailable,
  assertKiWritePrivilege,
  assertWritableDest,
  kiWriterFromContext,
} from './helpers';

const EMPTY_CHANGE_SET: MaintenanceChangeSet = {
  merges: [],
  contradictions: [],
  rewrites: [],
  summaries: [],
  relationships: [],
};

/** Items whose relationships a change set may move or remove. */
const mergedIdsOf = ({ merges, contradictions }: MaintenanceChangeSet): string[] => [
  ...merges.flatMap(({ survivor, absorbed }) => [survivor, ...absorbed]),
  ...contradictions.flatMap(({ ids }) => ids),
];

const namedIdsOf = (changeSet: MaintenanceChangeSet): string[] => [
  ...mergedIdsOf(changeSet),
  ...changeSet.rewrites.map(({ id }) => id),
  ...changeSet.summaries.map(({ id }) => id),
  ...changeSet.relationships.map(({ id }) => id),
];

export const getApplyMaintenanceChangesStepDefinition = ({
  getAiIndexService,
  isDreamingAvailable,
  checkWritePrivilege,
  getSessionMemoryService,
  getProposalsProvider,
  logger,
}: DreamingKiStepDependencies &
  Pick<DreamingStepDependencies, 'getSessionMemoryService'> & {
    /** With one, changes left for a person are put up as proposals. */
    getProposalsProvider: () => ProposalsProvider | undefined;
  }) =>
  createServerStepDefinition({
    ...applyMaintenanceChangesStepCommonDefinition,
    handler: async (context) => {
      const request = context.contextManager.getFakeRequest();
      const stepContext = context.contextManager.getContext();
      const { spaceId } = stepContext.workflow;
      await assertDreamingAvailable(isDreamingAvailable, spaceId);
      await assertKiWritePrivilege(checkWritePrivilege, request, spaceId);

      const {
        ai_index_id: aiIndexId,
        batch,
        fixes = [],
        plan_only: planOnly = false,
        planned_ids: plannedIdList = [],
        conflict_resolution: conflictResolution,
        conflict_policy: conflictPolicy,
        min_confidence: minConfidence,
        on_tie: onTie,
      } = context.input;
      const plannedIds = new Set(plannedIdList);
      if (batch && context.input.changes === undefined) {
        throw new ExecutionError({
          type: 'ValidationError',
          message: 'Pass the changes the model returned for the batch',
        });
      }
      const parsed = parseMaintenanceChanges(context.input.changes);
      if ('error' in parsed) {
        throw new ExecutionError({
          type: 'ValidationError',
          message: `The maintenance model returned invalid changes: ${parsed.error}`,
        });
      }
      const changeSet = batch ? withoutRepeats(parsed.changeSet, plannedIds) : EMPTY_CHANGE_SET;
      const { unplanned, overlapping } = splitByPlanned(changeSet, plannedIds);

      const aiIndex = await resolveDreamingAiIndex(getAiIndexService, aiIndexId, spaceId);
      assertWritableDest(aiIndexId, aiIndex.dest);
      const esClient = context.contextManager.getScopedEsClient();
      const reader = createMaintenanceReader({
        esClient,
        dest: aiIndex.dest,
        spaceId,
        aiIndexId,
        sessionMemoryService: await getSessionMemoryService(),
        abortSignal: context.abortSignal,
      });

      const kis = new Map(
        await reader.latestByIds([
          ...(batch?.items ?? []).map(({ id }) => id),
          ...(batch?.neighbors ?? []).map(({ id }) => id),
          ...(batch?.relationships ?? []).map(({ id }) => id),
          ...namedIdsOf(changeSet),
          ...fixes.map(({ id }) => id),
        ])
      );
      const links = await readLinks(reader, mergedIdsOf(changeSet), kis);

      const conflictSettings = conflictSettingsOf(
        aiIndex.dreaming.maintenance?.conflict_resolution,
        {
          conflict_resolution: conflictResolution,
          conflict_policy: conflictPolicy,
          min_confidence: minConfidence,
          on_tie: onTie,
        }
      );
      const audienceKi = batch?.items
        .map(({ id }) => kis.get(id))
        .find(
          (ki): ki is DreamedKi =>
            ki !== undefined && !isKiDeleted(ki) && audienceOf(ki) === batch.audience
        );
      const resolveContext = batch && {
        batch,
        kis,
        links,
        spaceId,
        plannedIds,
        conflictSettings,
      };
      const resolved = resolveContext
        ? resolveMaintenanceChanges(unplanned, resolveContext)
        : { groups: [], needsReview: [], reviewItems: [], held: [], rejected: [] };
      const unreplayed = [
        ...(batch ? parsed.rejected : []),
        ...(resolveContext ? resolveMaintenanceChanges(overlapping, resolveContext).rejected : []),
      ];
      if (batch && !audienceKi) {
        resolved.rejected.push(
          ...resolved.groups.map(({ item }) => ({
            item,
            reason: 'no item of the batch is left to take its permissions from',
          }))
        );
        resolved.groups = [];
      }

      const dryRun = planOnly ? new Map<string, PlannedWrite>() : undefined;
      const applyContext: ApplyContext = {
        esClient,
        aiIndexId,
        dest: aiIndex.dest,
        writer: kiWriterFromContext(stepContext),
        spaceId,
        memoryPermissions: new Map(),
        abortSignal: context.abortSignal,
        dryRun,
      };
      const fixGroups: MaintenanceGroup[] = fixes.map((fix) => ({
        item: `fix ${fix.id}`,
        writes: [],
        moves: [],
        tombstones: [fix.id],
        changes: [fix],
      }));
      const result = await applyMaintenanceGroups(
        { ...applyContext, audience: 'own' },
        fixGroups,
        emptyApplyResult()
      );
      await applyMaintenanceGroups(
        { ...applyContext, audience: { permissions: audienceKi?.permissions } },
        resolved.groups,
        result
      );
      const proposalsProvider = getProposalsProvider();
      if (!planOnly && proposalsProvider) {
        try {
          await proposeReviewItems(
            proposalsProvider,
            { aiIndexId, spaceId, request },
            resolved.held,
            kis
          );
        } catch (error) {
          logger.warn(
            `Could not put the changes left for review in AI index '${aiIndexId}' up as proposals: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
      }

      const rejected = [...unreplayed, ...resolved.rejected, ...result.rejected];
      logger.debug(
        `${planOnly ? 'Plan: maintenance' : 'Maintenance'} of AI index '${aiIndexId}' wrote ${
          result.written
        } KIs and tombstoned ${result.tombstoned.length}; ${
          resolved.needsReview.length
        } for review, ${rejected.length} rejected`
      );
      const output: ApplyMaintenanceChangesOutput = {
        written: result.written,
        changes: result.changes,
        needs_review: resolved.needsReview,
        review_items: resolved.reviewItems,
        rejected,
        ...(planOnly &&
          batch &&
          context.input.changes && {
            plans: [{ batch, changes: unplanned, rejected: unreplayed }],
          }),
      };
      return { output };
    },
  });

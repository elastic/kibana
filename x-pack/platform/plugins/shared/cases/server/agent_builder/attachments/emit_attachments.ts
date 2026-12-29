/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getLatestVersion, type VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import type { ToolHandlerContext } from '@kbn/agent-builder-server/tools';
import type { Case } from '../../../common/types/domain';
import {
  CASE_ATTACHMENT_TYPE,
  CASES_ATTACHMENT_TYPE,
  CASES_ATTACHMENT_MAX,
  type CaseAttachmentData,
  type CasesAttachmentData,
} from '../../../common/types/agent_builder/attachment_schemas';
import {
  CASES_UPDATED_UI_EVENT,
  type CasesUpdatedUiEventData,
} from '../../../common/types/agent_builder/ui_events';

export const toCaseAttachmentData = (theCase: Case, url?: string | null): CaseAttachmentData => ({
  id: theCase.id,
  incremental_id: theCase.incremental_id ?? null,
  title: theCase.title,
  description: theCase.description,
  status: theCase.status,
  severity: theCase.severity,
  totalAlerts: theCase.totalAlerts,
  totalComment: theCase.totalComment,
  tags: theCase.tags,
  owner: theCase.owner as CaseAttachmentData['owner'],
  assignees: theCase.assignees ?? [],
  category: theCase.category ?? null,
  created_at: theCase.created_at,
  updated_at: theCase.updated_at ?? null,
  total_observables: theCase.total_observables ?? null,
  url: url ?? null,
  connector_name: theCase.connector?.name ?? null,
  // Same count the UI sets on "Add to chat". `flattenCaseSavedObject` defaults `comments` to []
  // for cases loaded without them, so only a non-empty list (attachment write steps) is a real
  // count; otherwise `emitCaseAttachment` keeps the stored value while `updated_at` is unchanged.
  // The write response carries at most one comments page, so the count caps at MAX_DOCS_PER_PAGE
  // (the ES result window), the same ceiling as the UI's own fetch.
  ...(theCase.comments &&
    theCase.comments.length > 0 && {
      totalAttachments: theCase.comments.length,
    }),
});

/**
 * Augments a tool result with the IDs of attachments emitted during the call.
 * The agent uses these IDs to render the attachments inline with
 * `<render_attachment id="..." />`. Without this on the result, the LLM has
 * no way to reference the attachment and the UI falls back to a text label.
 */
export const injectAttachmentIds = <T extends { results: Array<{ data?: unknown }> }>(
  toolResult: T,
  attachmentIds: string[]
): T => {
  if (attachmentIds.length === 0 || !toolResult.results?.[0]) {
    return toolResult;
  }
  const [first, ...rest] = toolResult.results;
  const existingData = (first.data ?? {}) as Record<string, unknown>;
  return {
    ...toolResult,
    results: [
      {
        ...first,
        data: {
          ...existingData,
          attachment_ids: attachmentIds,
        },
      },
      ...rest,
    ],
  };
};

const findCaseAttachments = (
  attachments: ToolHandlerContext['attachments'],
  caseId: string
): VersionedAttachment[] =>
  attachments.getActive().filter((attachment) => {
    if (attachment.type !== CASE_ATTACHMENT_TYPE) {
      return false;
    }
    const latestData = getLatestVersion(attachment)?.data as
      | Partial<CaseAttachmentData>
      | undefined;
    return latestData?.id === caseId;
  });

// `update` awaits validation before it pushes the new version, so two tool calls updating the same
// attachment through different `forToolCall` views would each carry forward the same stale
// `previous` and the later write would drop the earlier one's fresh `totalAttachments`. The lock is
// keyed by the stored record, which every view of one conversation shares; ids alone are not
// unique across conversations ("Add to chat" uses `case:<caseId>` everywhere), so an id key would
// make unrelated conversations wait on each other. The entry is deleted once its tail settles.
const attachmentUpdateQueues = new WeakMap<VersionedAttachment, Promise<unknown>>();
let heldAttachmentUpdateLocks = 0;

/** Test-only: number of held per-attachment update locks. Do not use in production code. */
export const pendingAttachmentUpdateLocks = (): number => heldAttachmentUpdateLocks;

const withAttachmentUpdateLock = async <T>(
  record: VersionedAttachment,
  run: () => Promise<T>
): Promise<T> => {
  const previous = attachmentUpdateQueues.get(record);
  if (!previous) {
    heldAttachmentUpdateLocks++;
  }
  const current = (previous ?? Promise.resolve()).then(run);
  const tail = current.then(
    () => undefined,
    () => undefined
  );
  attachmentUpdateQueues.set(record, tail);
  try {
    return await current;
  } finally {
    if (attachmentUpdateQueues.get(record) === tail) {
      attachmentUpdateQueues.delete(record);
      heldAttachmentUpdateLocks--;
    }
  }
};

// `updated_at` is null until the case's first update, so a null snapshot predates any dated one.
const isOlderCaseSnapshot = (
  next: CaseAttachmentData,
  previous: Partial<CaseAttachmentData> | undefined
): boolean => {
  if (!previous?.updated_at) {
    return false;
  }
  if (!next.updated_at) {
    return true;
  }
  return Date.parse(next.updated_at) < Date.parse(previous.updated_at);
};

const updateCaseAttachment = (
  attachments: ToolHandlerContext['attachments'],
  record: VersionedAttachment,
  data: CaseAttachmentData,
  description: string
): Promise<string> =>
  withAttachmentUpdateLock(record, async () => {
    const { id } = record;
    // `record` is the shared store entry, so this reads the latest version written by any view.
    const previous = getLatestVersion(record)?.data as Partial<CaseAttachmentData> | undefined;
    // A parallel read can finish after a write to the same case: keep the newer snapshot.
    if (isOlderCaseSnapshot(data, previous)) {
      return id;
    }
    // `update` replaces the whole version's data, so carry forward the UI-supplied `url` and
    // `totalAttachments` (read inside the lock). The count only holds while `updated_at` is
    // unchanged: deleting an attachment bumps it, and a stale number is worse than none.
    const totalAttachments =
      data.totalAttachments ??
      (data.updated_at === previous?.updated_at ? previous?.totalAttachments : undefined);
    await attachments.update(id, {
      data: {
        ...data,
        url: data.url ?? previous?.url ?? null,
        ...(totalAttachments !== undefined && { totalAttachments }),
      },
      description,
    });
    return id;
  });

export const emitCaseAttachment = async (
  attachments: ToolHandlerContext['attachments'],
  data: CaseAttachmentData,
  description?: string
): Promise<string> => {
  const resolvedDescription = description ?? `Case: ${data.title}`;
  const [existing] = findCaseAttachments(attachments, data.id);
  if (existing) {
    return updateCaseAttachment(attachments, existing, data, resolvedDescription);
  }

  const added = await attachments.add({
    type: CASE_ATTACHMENT_TYPE,
    data,
    description: resolvedDescription,
  });

  // Tool calls from one model message run in parallel, each with its own `forToolCall` view over
  // one shared state, and `add` awaits validation before storing: concurrent emits for the same
  // new case can all miss the check above and each add. Per-view locking can't see across views,
  // so reconcile on the shared state instead: the earliest attachment for the case wins and a
  // later one folds its data into it and removes itself, so every racer ends up with one id.
  const [winner] = findCaseAttachments(attachments, data.id);
  if (!winner || winner.id === added.id) {
    return added.id;
  }
  attachments.permanentDelete(added.id);
  // Drop the loser's add/delete changes so the transient duplicate is never surfaced as events.
  attachments.drainChanges(({ attachment_id: changedId }) => changedId === added.id);
  return updateCaseAttachment(attachments, winner, data, resolvedDescription);
};

export const emitCasesAttachment = async (
  attachments: ToolHandlerContext['attachments'],
  cases: CaseAttachmentData[],
  total: number,
  url?: string | null,
  description?: string
): Promise<string> => {
  const data: CasesAttachmentData = {
    cases: cases.slice(0, CASES_ATTACHMENT_MAX),
    total,
    url: url ?? null,
  };
  const added = await attachments.add({
    type: CASES_ATTACHMENT_TYPE,
    data,
    description: description ?? `${total} case(s)`,
  });
  return added.id;
};

/**
 * Emits the appropriate case attachment(s) from a step handler's tool result.
 * Many cases workflow steps return either `{ case: Case }` (single) or
 * `{ cases: Case[] }` (bulk). This helper picks the right emitter so write
 * tools (manage, attachments, observables) surface the affected case(s) to
 * the user as structured attachments rather than relying on text output.
 *
 * Also sends a `cases:updated` UI event so an open case view can refresh.
 *
 * Returns the IDs of the emitted attachment(s). The caller should surface
 * these to the LLM via the tool result so the agent can render them inline
 * with `<render_attachment id="..." />`.
 */
export const emitFromStepResult = async (
  { attachments, events }: Pick<ToolHandlerContext, 'attachments' | 'events'>,
  toolResult: { results: Array<{ data?: unknown }> }
): Promise<string[]> => {
  const data = toolResult.results?.[0]?.data as { case?: Case; cases?: Case[] } | undefined;
  if (!data) return [];
  const caseIds = data.case
    ? [data.case.id]
    : Array.isArray(data.cases)
      ? data.cases.map(({ id }) => id)
      : [];
  if (caseIds.length > 0) {
    events.sendUiEvent<typeof CASES_UPDATED_UI_EVENT, CasesUpdatedUiEventData>(
      CASES_UPDATED_UI_EVENT,
      { caseIds }
    );
  }
  if (data.case) {
    const id = await emitCaseAttachment(attachments, toCaseAttachmentData(data.case));
    return [id];
  }
  if (Array.isArray(data.cases) && data.cases.length > 0) {
    // If only a single case was returned, treat it like a singular case attachment
    if (data.cases.length === 1) {
      const id = await emitCaseAttachment(attachments, toCaseAttachmentData(data.cases[0]));
      return [id];
    }
    const id = await emitCasesAttachment(
      attachments,
      data.cases.map((c) => toCaseAttachmentData(c)),
      data.cases.length
    );
    return [id];
  }
  return [];
};

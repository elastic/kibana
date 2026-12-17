/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { diffLines } from 'diff';
import equal from 'fast-deep-equal';
import { omit } from 'lodash';

import type { ObjectChange } from '@kbn/change-history';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type {
  AuthenticatedUser,
  KibanaRequest,
  KibanaResponseFactory,
  RequestHandlerContext,
  RouteMethod,
  SavedObjectsClientContract,
} from '@kbn/core/server';

import type { SavedObject, SavedObjectReference } from '@kbn/core-saved-objects-api-server';
import type {
  DashboardPanel,
  DashboardSection,
  DashboardState,
} from '@kbn/as-code-dashboard-schema';
import type { DashboardSavedObjectAttributes } from '../dashboard_saved_object';
import type { getDashboardStateSchema } from '../api/dashboard_state_schemas';
import type { Warnings } from '../api/types';
import { transformDashboardOut } from '../api/transforms';
import { getReplacementDashboardPanel } from '../api/transforms/out/get_replacement_dashboard_panel';
import { getErrorMessage } from '../api/transforms/utils';
import { isDashboardSection } from '../../common';
import { DASHBOARD_SAVED_OBJECT_TYPE } from '../../common/constants';
import { logger, securityService, spacesService } from '../kibana_services';
import { getChangeHistoryClient } from './change_history_service';

export const INITIAL_HISTORY_SEQUENCE = 1;

const toDiffText = (value: object): string => JSON.stringify(value, null, 2);

// Max edit length (added + removed lines) before the line diff gives up
const MAX_DIFF_EDIT_LENGTH = 1000;

/**
 * Number of changed line blocks between two pretty-printed JSON snapshots, matching the history
 * diff navigator. Undefined if the line diff is too expensive to compute.
 */
export const countChangedLineBlocks = (previous: object, current: object): number | undefined => {
  const changes = diffLines(toDiffText(previous), toDiffText(current), {
    maxEditLength: MAX_DIFF_EDIT_LENGTH,
  });
  if (!changes) return undefined;

  let blocks = 0;
  let inChangedBlock = false;
  for (const { added, removed } of changes) {
    const isChanged = Boolean(added || removed);
    if (isChanged && !inChangedBlock) blocks++;
    inChangedBlock = isChanged;
  }
  return blocks;
};

// Granted by both `all` and `minimal_all`, so editors with customized sub-feature privileges
// (e.g. without short URLs or search sessions) are not rejected.
const DASHBOARD_EDIT_ACTION = `saved_object:${DASHBOARD_SAVED_OBJECT_TYPE}/update`;

/**
 * Whether the stored content (attributes or references, ignoring the history sequence) differs between two versions of a dashboard.
 */
export const hasContentChanged = (
  existing: Pick<SavedObject<DashboardSavedObjectAttributes>, 'attributes' | 'references'>,
  next: Pick<SavedObject<DashboardSavedObjectAttributes>, 'attributes' | 'references'>
): boolean =>
  // the history sequence is bookkeeping, not content
  !equal(omit(existing.attributes, 'historySequence'), omit(next.attributes, 'historySequence')) ||
  !equal(existing.references, next.references);

/**
 * Builds the snapshot to record in history from the stored attributes, always in the dashboard-app
 * panel format. Returns undefined if the snapshot cannot be built, since history is best-effort.
 */
export const getHistorySnapshot = async ({
  dashboardId,
  attributes,
  references,
  strictValidationSchema,
}: {
  dashboardId: string;
  attributes: DashboardSavedObjectAttributes;
  references: SavedObjectReference[];
  strictValidationSchema: ReturnType<typeof getDashboardStateSchema>;
}): Promise<DashboardState | undefined> => {
  try {
    const { dashboardState } = await transformDashboardOut(
      attributes,
      references,
      strictValidationSchema,
      {
        isDashboardAppRequest: true,
      }
    );
    return dashboardState;
  } catch (e) {
    logger.warn(
      `Unable to build change history snapshot for dashboard ${dashboardId}: ${e.message}`
    );
    return undefined;
  }
};

/**
 * A Dashboard app format state from history with its panels, top level and in sections, replaced
 * as a read replaces them. A panel whose replacement throws is dropped, logged and returned as a
 * `dropped_panel` warning, as a read returns it.
 */
export const replaceHistoryPanels = async (
  state: DashboardState,
  savedObjectsClient: SavedObjectsClientContract,
  { dashboardId, changeId }: { dashboardId: string; changeId: string }
): Promise<{ state: DashboardState; warnings: Warnings }> => {
  const warnings: Warnings = [];
  if (!state.panels) return { state, warnings };

  const replaceOrDrop = async (panel: DashboardPanel): Promise<DashboardPanel[]> => {
    try {
      const replacement = await getReplacementDashboardPanel(panel, {
        isDashboardAppRequest: true,
        savedObjectsClient,
      });
      return [replacement ?? panel];
    } catch (err) {
      const errorMessage = getErrorMessage(err);
      logger.warn(
        `Unable to replace a panel of change history version ${changeId} of dashboard ${dashboardId}: ${errorMessage}`
      );
      warnings.push({
        type: 'dropped_panel',
        panel_type: panel.type,
        panel_config: panel.config,
        message: `Unable to replace panel. Error: ${errorMessage}`,
      });
      return [];
    }
  };

  const replaceItem = async (
    item: DashboardPanel | DashboardSection
  ): Promise<Array<DashboardPanel | DashboardSection>> =>
    isDashboardSection(item)
      ? [{ ...item, panels: (await Promise.all(item.panels.map(replaceOrDrop))).flat() }]
      : replaceOrDrop(item);

  const panels = (await Promise.all(state.panels.map(replaceItem))).flat();
  return { state: { ...state, panels }, warnings };
};

/**
 * Sequences of the dashboard's change history. Used when the saved object has no stored
 * `historySequence` (a new dashboard, or one saved before it was stored), and history outlives
 * the saved object (deleting a dashboard does not delete its history)
 */
export const getHistorySequences = async ({
  spaceId = 'default',
  dashboardId,
}: {
  spaceId: string | undefined;
  dashboardId: string;
}): Promise<{ latest: number | undefined; next: number }> => {
  let latest: number | undefined;
  try {
    const {
      items: [latestItem],
    } = await (
      await getChangeHistoryClient()
    ).getHistory(spaceId, 'dashboard', dashboardId, { size: 1 });
    const latestSequence = latestItem?.object.sequence;
    latest = typeof latestSequence === 'number' ? latestSequence : undefined;
  } catch (e) {
    logger.warn(
      `Unable to read change history sequence for dashboard ${dashboardId}: ${e.message}`
    );
    latest = undefined;
  }
  return { latest, next: latest === undefined ? INITIAL_HISTORY_SEQUENCE : latest + 1 };
};

/**
 * The sequence of the next version of a dashboard. A dashboard that stores its history sequence
 * continues from it; otherwise it continues from the history, which outlives the saved object.
 */
export const getNextHistorySequence = async ({
  spaceId,
  dashboardId,
  currentSequence,
}: {
  spaceId: string | undefined;
  dashboardId: string;
  currentSequence: number | undefined;
}): Promise<number> =>
  typeof currentSequence === 'number'
    ? currentSequence + 1
    : (await getHistorySequences({ spaceId, dashboardId })).next;

export const addToHistory = async ({
  user,
  spaceId = 'default',
  dashboardId,
  snapshot,
  previousSnapshot,
  timestamp,
  sequence,
  restoredFrom,
  type = 'update',
}: {
  /** Null when security is disabled; the change is then recorded without an actor. */
  user: Pick<AuthenticatedUser, 'username' | 'profile_uid'> | null;
  spaceId: string | undefined;
  dashboardId: string;
  snapshot: DashboardState;
  /** Pre-change state the change count is computed against; omitted when there is no predecessor (e.g. create). */
  previousSnapshot?: DashboardState;
  timestamp: string;
  sequence: number;
  restoredFrom?: number;
  type?: 'update' | 'create' | 'delete';
}) => {
  let client;
  try {
    client = await getChangeHistoryClient();
  } catch {
    return;
  }

  const change: ObjectChange = {
    objectType: 'dashboard',
    objectId: dashboardId,
    sequence,
    timestamp,
    snapshot, // post-change state
  };

  try {
    // Diffed against the pre-update saved object, not the latest history event, which may not be
    // searchable yet. Stored with the event so listing history doesn't need to diff every snapshot.
    const changeCount = previousSnapshot
      ? countChangedLineBlocks(previousSnapshot, snapshot)
      : undefined;

    await client.log(change, {
      action: `dashboard_${type}`,
      username: user?.username ?? '', // if no user, record without actor
      userProfileId: user?.profile_uid,
      spaceId,
      data: {
        metadata: {
          ...(changeCount !== undefined && { changeCount }),
          ...(typeof restoredFrom === 'number' && { restoredFrom }),
        },
      },
      // restores and deletes must be searchable immediately (listing, ID recreation)
      refresh: restoredFrom || type === 'delete' ? 'wait_for' : undefined,
    });
  } catch {
    // history is best-effort; a failed write must not fail the save
  }
};

export const CHANGE_HISTORY_ROUTE_SECURITY = {
  authz: {
    enabled: false,
    reason: 'This route delegates authorization to the scoped ES client',
  },
} as const;

/**
 * Checks the privilege to edit dashboards (held by `all` and `minimal_all`) and access to the target dashboard saved object, then resolves the change history client and space for a
 * request, along with the saved dashboard's current history sequence (its stored `historySequence`).
 * Returns the error response to send when the request cannot be served.
 */
export const getChangeHistoryContext = async <P, Q, B, M extends RouteMethod>(
  ctx: RequestHandlerContext,
  req: KibanaRequest<P, Q, B, M>,
  res: KibanaResponseFactory,
  dashboardId: string
) => {
  const core = await ctx.core;
  const spaceId = spacesService?.getSpaceId(req) ?? 'default';
  // the privileges API is unavailable when Elasticsearch security is disabled; in that case, requests are not subject to RBAC
  const isRbacEnabled = securityService?.authz.mode.useRbacForRequest(req) ?? false;
  if (isRbacEnabled) {
    const { has_all_requested: hasAllPrivileges } =
      await core.elasticsearch.client.asCurrentUser.security.hasPrivileges({
        application: [
          {
            application: 'kibana-.kibana',
            resources: [`space:${spaceId}`],
            privileges: [DASHBOARD_EDIT_ACTION],
          },
        ],
      });
    if (!hasAllPrivileges) return { error: res.forbidden() };
  }

  // history is read with an internally privileged client, so access to the dashboard must be verified
  let storedSequence: number | undefined;
  try {
    const { attributes } = await core.savedObjects.client.get<DashboardSavedObjectAttributes>(
      DASHBOARD_SAVED_OBJECT_TYPE,
      dashboardId
    );
    storedSequence = attributes.historySequence;
  } catch (e) {
    if (SavedObjectsErrorHelpers.isNotFoundError(e)) return { error: res.notFound() };
    if (SavedObjectsErrorHelpers.isForbiddenError(e)) return { error: res.forbidden() };
    throw e;
  }

  let client;
  try {
    client = await getChangeHistoryClient();
  } catch {
    return {
      error: res.customError({ statusCode: 503, body: 'Change history service is not ready' }),
    };
  }
  // the saved object is the source of truth; dashboards saved before the sequence was stored fall back to history
  const currentSequence =
    typeof storedSequence === 'number'
      ? storedSequence
      : (await getHistorySequences({ spaceId, dashboardId })).latest;
  return { client, spaceId, currentSequence };
};

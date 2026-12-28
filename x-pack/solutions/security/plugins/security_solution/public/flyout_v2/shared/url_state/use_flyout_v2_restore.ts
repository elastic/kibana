/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useHistory } from 'react-router-dom';
import type { DataTableRecord } from '@kbn/discover-utils';
import { ElasticRequestState } from '@kbn/unified-doc-viewer';
import { useEsDocSearch } from '@kbn/unified-doc-viewer-plugin/public';
import { isEqual, omit } from 'lodash/fp';
import type { Indicator } from '../../../../common/threat_intelligence/types/indicator';
import type { EntityType } from '../../../../common/entity_analytics/types';
import type { FlowTargetSourceDest } from '../../../../common/search_strategy/security_solution/network';
import type { ManagedUserHit } from '../../../../common/search_strategy/security_solution/users/managed_details';
import type { RiskScoreLeftPanelSubTab } from '../components/left_panel_header';
import { FLYOUT_ORIGIN, type FlyoutOrigin } from '../../../common/lib/telemetry';
import { useDataView } from '../../../data_view_manager/hooks/use_data_view';
import { PageScope } from '../../../data_view_manager/constants';
import type { FlyoutApi } from '../../use_flyout_api';
import { useFlyoutApi } from '../../use_flyout_api';
import { getAttackAlertIds } from '../../attack/utils/get_attack_alert_ids';
import { getGraphEntryPointFromOrigin } from '../utils/get_graph_entry_point';
import type {
  AnalyzerDescriptor,
  AttackCorrelationsDescriptor,
  AttackDescriptor,
  AttackEntitiesDescriptor,
  CspMisconfigurationDescriptor,
  CspVulnerabilityDescriptor,
  DocumentCorrelationsDescriptor,
  DocumentDescriptor,
  DocumentEntitiesDescriptor,
  DocumentFromPatternDescriptor,
  DocumentGraphDescriptor,
  DocumentInvestigationGuideDescriptor,
  DocumentPrevalenceDescriptor,
  DocumentResponseDescriptor,
  DocumentThreatIntelligenceDescriptor,
  EntityAlertsInsightsDescriptor,
  EntityAnomalyInsightsDescriptor,
  EntityDescriptorMode,
  EntityEntraInsightsDescriptor,
  EntityGraphViewDescriptor,
  EntityMisconfigurationInsightsDescriptor,
  EntityOktaInsightsDescriptor,
  EntityResolutionDescriptor,
  EntityRiskInputsDescriptor,
  EntityVulnerabilityInsightsDescriptor,
  FlyoutDescriptor,
  FlyoutV2UrlParamValue,
  GenericEntityDescriptor,
  HostDescriptor,
  IocDescriptor,
  NetworkDescriptor,
  NotesDescriptor,
  RuleDescriptor,
  ServiceDescriptor,
  SessionViewDescriptor,
  UserDescriptor,
} from './flyout_v2_url_param';
import { decodeFlyoutV2UrlParam } from './flyout_v2_url_param';
import { consumeFlyoutV2UrlWrite } from './flyout_v2_url_write_guard';
import { DEFAULT_PREVIEW_INDEX } from '../../../../common/constants';

/**
 * Compares two flyoutV2 stacks ignoring `origin` (telemetry-only) so a writer rewrite of the
 * same logical chain does not look like a new deep link.
 */
const areSameFlyoutV2Descriptors = (
  a: FlyoutV2UrlParamValue | null | undefined,
  b: FlyoutV2UrlParamValue | null | undefined
): boolean => {
  if (a === b) return true;
  if (!a?.length || !b?.length || a.length !== b.length) return false;

  return a.every((descriptor, index) =>
    isEqual(omit('origin', descriptor), omit('origin', b[index]))
  );
};

// ---------------------------------------------------------------------------
// Constants — which descriptor kinds require an async data fetch
// ---------------------------------------------------------------------------

/**
 * Descriptor kinds that require resolving the document's DataTableRecord (via `useEsDocSearch`)
 * before the tool flyout can be opened.
 */
const NEEDS_DOC_HIT = new Set<string>([
  'analyzer',
  'sessionView',
  'documentEntities',
  'documentCorrelations',
  'documentPrevalence',
  'documentResponse',
  'documentThreatIntelligence',
  'documentInvestigationGuide',
  'documentGraph',
  'notes',
]);

/** Descriptor kinds that require pre-fetching the attack's DataTableRecord. */
const NEEDS_ATTACK_HIT = new Set<string>(['attackCorrelations', 'attackEntities']);

// ---------------------------------------------------------------------------
// Per-kind restorer helpers (pure functions, not hooks)
// ---------------------------------------------------------------------------

export interface RestoreContext {
  docHit?: DataTableRecord;
  attackHit?: DataTableRecord;
  iocIndicator?: Indicator;
}

/**
 * Rebuilds an `Indicator` from its fetched record. Carries `_index` through (the `Indicator` type
 * only declares `_id`/`fields`, but the IOC opener reads `_index` off the raw hit to re-persist the
 * URL descriptor). Without it, re-opening on restore would rewrite the descriptor with an empty
 * index and a second refresh would no longer restore the flyout.
 */
export const recordToIndicator = (record: DataTableRecord): Indicator =>
  ({
    _id: record.raw._id ?? '',
    _index: record.raw._index,
    fields: (record.raw.fields ?? {}) as Indicator['fields'],
  }) as Indicator;

/**
 * Builds the tool-header "show entity" callback for a restored entity tool flyout.
 *
 * Entity tools open with `session: 'start'`, so the entity main flyout is not persisted alongside
 * the tool: on refresh only the tool descriptor is in the URL and there is no parent entity flyout.
 * The shared tools header hides its source context (the entity name + icon) unless it is given a
 * title-click handler, so without this callback a restored tool flyout would lose the host/user
 * info in its header. Rebuilding it here restores both the header label and the
 * click-to-open-entity behaviour the live flyout provides via its own `onShowEntity` handler.
 */
const buildShowEntityCallback = (
  api: FlyoutApi,
  {
    entityType,
    entityName,
    entityId,
    scopeId,
    mode,
  }: {
    entityType?: string;
    entityName: string;
    entityId?: string;
    scopeId?: string;
    mode?: EntityDescriptorMode;
  }
): (() => void) => {
  return () => {
    switch (entityType) {
      case 'user':
        api.openUserFlyoutAsChild({
          userName: entityName,
          entityId,
          scopeId,
          mode,
          title: entityName,
        });
        break;
      case 'service':
        api.openServiceFlyoutAsChild({
          serviceName: entityName,
          entityId,
          scopeId,
          mode,
          title: entityName,
        });
        break;
      case 'host':
        api.openHostFlyoutAsChild({
          hostName: entityName,
          entityId,
          scopeId,
          mode,
          title: entityName,
        });
        break;
      default:
        // Generic / unknown entity type: only openable when we have the canonical entity id.
        if (entityId) {
          api.openGenericEntityFlyoutAsChild({
            scopeId: scopeId ?? '',
            entityId,
            title: entityName,
          });
        }
    }
  };
};

/**
 * Open a descriptor as the first/main flyout (session = 'start').
 * Mutually exclusive with `openDescriptorAsChild`.
 *
 * Exported for reuse by `useLegacyFlyoutUrlInterop`.
 */
export const openDescriptorAsStart = (
  descriptor: FlyoutDescriptor,
  ctx: RestoreContext,
  api: FlyoutApi,
  originOverride?: FlyoutOrigin
): void => {
  const { kind } = descriptor;
  const origin = originOverride ?? descriptor.origin;
  const originParams = origin ? { origin } : {};
  // Read the descriptor's own origin, not the restore override: a cold restore carries none
  // (default entry point), while a view opened from the AI chat attachment carries its origin.
  const graphEntryPoint = getGraphEntryPointFromOrigin(descriptor.origin);

  switch (kind) {
    // --- Document main flyouts ---
    case 'document': {
      const { documentId, indexName } = descriptor as DocumentDescriptor;
      api.openDocumentFlyoutFromIndex({
        documentId,
        indexName,
        ...originParams,
      });
      break;
    }
    case 'documentFromPattern': {
      const { documentId, indexName } = descriptor as DocumentFromPatternDescriptor;
      api.openDocumentFlyoutFromPattern({
        documentId,
        indexName,
        ...originParams,
      });
      break;
    }

    // --- Document tools (require resolved docHit) ---
    case 'analyzer': {
      const d = descriptor as AnalyzerDescriptor;
      if (ctx.docHit) {
        api.openAnalyzer({ hit: ctx.docHit, ...originParams });
      } else {
        api.openDocumentFlyoutFromIndex({
          documentId: d.documentId,
          indexName: d.indexName,
          ...originParams,
        });
      }
      break;
    }
    case 'sessionView': {
      const d = descriptor as SessionViewDescriptor;
      if (ctx.docHit) {
        api.openSessionView({
          hit: ctx.docHit,
          jumpToCursor: d.jumpToCursor,
          jumpToEntityId: d.jumpToEntityId,
          ...originParams,
        });
      } else {
        api.openDocumentFlyoutFromIndex({
          documentId: d.documentId,
          indexName: d.indexName,
          ...originParams,
        });
      }
      break;
    }
    case 'documentEntities': {
      const d = descriptor as DocumentEntitiesDescriptor;
      if (ctx.docHit) {
        api.openDocumentEntities({ hit: ctx.docHit, scopeId: d.scopeId, ...originParams });
      } else {
        api.openDocumentFlyoutFromIndex({
          documentId: d.documentId,
          indexName: d.indexName,
          ...originParams,
        });
      }
      break;
    }
    case 'documentCorrelations': {
      const d = descriptor as DocumentCorrelationsDescriptor;
      if (ctx.docHit) {
        api.openDocumentCorrelations({
          hit: ctx.docHit,
          scopeId: d.scopeId,
          ...originParams,
          // Provide a default onShowAlert that opens the alert as a child flyout.
          onShowAlert: (alertId, indexName) =>
            api.openDocumentFlyoutFromIndexAsChild({ documentId: alertId, indexName }),
        });
      } else {
        api.openDocumentFlyoutFromIndex({
          documentId: d.documentId,
          indexName: d.indexName,
          ...originParams,
        });
      }
      break;
    }
    case 'documentPrevalence': {
      const d = descriptor as DocumentPrevalenceDescriptor;
      if (ctx.docHit) {
        api.openDocumentPrevalence({
          hit: ctx.docHit,
          scopeId: d.scopeId,
          investigationFields: d.investigationFields,
          ...originParams,
        });
      } else {
        api.openDocumentFlyoutFromIndex({
          documentId: d.documentId,
          indexName: d.indexName,
          ...originParams,
        });
      }
      break;
    }
    case 'documentResponse': {
      const d = descriptor as DocumentResponseDescriptor;
      if (ctx.docHit) {
        api.openDocumentResponse({ hit: ctx.docHit, ...originParams });
      } else {
        api.openDocumentFlyoutFromIndex({
          documentId: d.documentId,
          indexName: d.indexName,
          ...originParams,
        });
      }
      break;
    }
    case 'documentThreatIntelligence': {
      const d = descriptor as DocumentThreatIntelligenceDescriptor;
      if (ctx.docHit) {
        api.openDocumentThreatIntelligence({ hit: ctx.docHit, ...originParams });
      } else {
        api.openDocumentFlyoutFromIndex({
          documentId: d.documentId,
          indexName: d.indexName,
          ...originParams,
        });
      }
      break;
    }
    case 'documentInvestigationGuide': {
      const d = descriptor as DocumentInvestigationGuideDescriptor;
      if (ctx.docHit) {
        api.openDocumentInvestigationGuide({ hit: ctx.docHit, ...originParams });
      } else {
        api.openDocumentFlyoutFromIndex({
          documentId: d.documentId,
          indexName: d.indexName,
          ...originParams,
        });
      }
      break;
    }
    case 'documentGraph': {
      const d = descriptor as DocumentGraphDescriptor;
      if (ctx.docHit) {
        api.openDocumentGraph({ hit: ctx.docHit, ...originParams });
      } else {
        api.openDocumentFlyoutFromIndex({
          documentId: d.documentId,
          indexName: d.indexName,
          ...originParams,
        });
      }
      break;
    }
    case 'notes': {
      const d = descriptor as NotesDescriptor;
      if (ctx.docHit) {
        api.openNotes({ hit: ctx.docHit, ...originParams });
      } else {
        api.openDocumentFlyoutFromIndex({
          documentId: d.documentId,
          indexName: d.indexName,
          ...originParams,
        });
      }
      break;
    }

    // --- Attack main flyout + tools ---
    case 'attack': {
      const { attackId, indexName } = descriptor as AttackDescriptor;
      api.openAttackFlyout({
        attackId,
        indexName,
        ...originParams,
      });
      break;
    }
    case 'attackCorrelations': {
      const d = descriptor as AttackCorrelationsDescriptor;
      if (ctx.attackHit) {
        api.openAttackCorrelations({
          hit: ctx.attackHit,
          alertIds: getAttackAlertIds(ctx.attackHit),
          ...originParams,
        });
      } else {
        api.openAttackFlyout({
          attackId: d.attackId,
          indexName: d.indexName,
          ...originParams,
        });
      }
      break;
    }
    case 'attackEntities': {
      const d = descriptor as AttackEntitiesDescriptor;
      if (ctx.attackHit) {
        api.openAttackEntities({
          hit: ctx.attackHit,
          alertIds: getAttackAlertIds(ctx.attackHit),
          ...originParams,
        });
      } else {
        api.openAttackFlyout({
          attackId: d.attackId,
          indexName: d.indexName,
          ...originParams,
        });
      }
      break;
    }

    // --- Entity main flyouts ---
    case 'host': {
      const { hostName, entityId, scopeId, mode } = descriptor as HostDescriptor;
      api.openHostFlyout({
        hostName,
        entityId,
        scopeId,
        mode,
        ...originParams,
        graphEntryPoint,
      });
      break;
    }
    case 'user': {
      const { userName, entityId, scopeId, mode } = descriptor as UserDescriptor;
      api.openUserFlyout({
        userName,
        entityId,
        scopeId,
        mode,
        ...originParams,
        graphEntryPoint,
      });
      break;
    }
    case 'service': {
      const { serviceName, entityId, scopeId, mode } = descriptor as ServiceDescriptor;
      api.openServiceFlyout({
        serviceName,
        entityId,
        scopeId,
        mode,
        ...originParams,
        graphEntryPoint,
      });
      break;
    }
    case 'genericEntity': {
      const { scopeId, entityId, entityDocId } = descriptor as GenericEntityDescriptor;
      if (!entityId && !entityDocId) break;
      const idProps =
        entityId && entityDocId
          ? { entityId, entityDocId }
          : entityId
            ? { entityId }
            : { entityDocId: entityDocId as string };
      api.openGenericEntityFlyout({ scopeId, ...idProps, ...originParams });
      break;
    }

    // --- Entity tools ---
    case 'entityRiskInputs': {
      const d = descriptor as EntityRiskInputsDescriptor;
      api.openEntityRiskInputs({
        entityType: d.entityType as unknown as
          | EntityType.host
          | EntityType.user
          | EntityType.service,
        entityName: d.entityName,
        entityId: d.entityId,
        ...(d.subTab ? { subTab: d.subTab as RiskScoreLeftPanelSubTab } : {}),
        scopeId: d.scopeId,
        ...originParams,
        onShowEntity: buildShowEntityCallback(api, {
          entityType: d.entityType,
          entityName: d.entityName,
          entityId: d.entityId,
          scopeId: d.scopeId,
        }),
      });
      break;
    }
    case 'entityAnomalyInsights': {
      const d = descriptor as EntityAnomalyInsightsDescriptor;
      api.openEntityAnomalyInsights({
        entityType: d.entityType as unknown as EntityType.host | EntityType.user,
        value: d.value,
        entityId: d.entityId,
        mode: d.mode,
        scopeId: d.scopeId,
        ...originParams,
        onOpenEntity: buildShowEntityCallback(api, {
          entityType: d.entityType,
          entityName: d.value,
          entityId: d.entityId,
          scopeId: d.scopeId,
          mode: d.mode,
        }),
      });
      break;
    }
    case 'entityAlertsInsights': {
      const d = descriptor as EntityAlertsInsightsDescriptor;
      api.openEntityAlertsInsights({
        entityType: d.entityType as unknown as
          | EntityType.host
          | EntityType.user
          | EntityType.service
          | EntityType.generic,
        value: d.value,
        entityId: d.entityId,
        mode: d.mode,
        scopeId: d.scopeId,
        ...originParams,
        onShowEntity: buildShowEntityCallback(api, {
          entityType: d.entityType,
          entityName: d.value,
          entityId: d.entityId,
          scopeId: d.scopeId,
          mode: d.mode,
        }),
      });
      break;
    }
    case 'entityMisconfigurationInsights': {
      const d = descriptor as EntityMisconfigurationInsightsDescriptor;
      api.openEntityMisconfigurationInsights({
        entityType: d.entityType as unknown as
          | EntityType.host
          | EntityType.user
          | EntityType.generic,
        value: d.value,
        entityId: d.entityId,
        mode: d.mode,
        ...originParams,
        onShowEntity: buildShowEntityCallback(api, {
          entityType: d.entityType,
          entityName: d.value,
          entityId: d.entityId,
          mode: d.mode,
        }),
      });
      break;
    }
    case 'entityVulnerabilityInsights': {
      const d = descriptor as EntityVulnerabilityInsightsDescriptor;
      api.openEntityVulnerabilityInsights({
        value: d.value,
        entityId: d.entityId,
        entityType: d.entityType as unknown as EntityType.host | EntityType.generic | undefined,
        mode: d.mode,
        ...originParams,
        onShowHost: buildShowEntityCallback(api, {
          entityType: d.entityType,
          entityName: d.value,
          entityId: d.entityId,
          mode: d.mode,
        }),
      });
      break;
    }
    case 'entityGraphView': {
      const d = descriptor as EntityGraphViewDescriptor;
      const entityIds = d.entityIds ?? (d.entityId ? [d.entityId] : []);
      const [firstEntityId] = entityIds;
      if (!firstEntityId) break;
      const label = d.label ?? d.entityName ?? '';
      api.openEntityGraphView({
        entityIds,
        scopeId: d.scopeId,
        label,
        mode: d.mode,
        ...originParams,
        // Read the descriptor's own origin, not the restore override: a cold restore carries none,
        // so nothing is reported, while a descriptor created by an in-session action (such as the
        // AI chat attachment) carries its origin.
        entryPoint: getGraphEntryPointFromOrigin(descriptor.origin),
        // `mode` is only set by the graph for the origin entity, so a related entity opens in single mode.
        onShowEntity: ({ engineType, entityId, entityName, mode }) =>
          api.openEntityDetailsAsChild({
            engineType,
            entityId,
            entityName,
            scopeId: d.scopeId,
            origin: FLYOUT_ORIGIN.GRAPH_NODE,
            mode,
          }),
        // Only a graph of one entity opened from that entity has an originating entity to show: the
        // `entityType` is only written for it. A group graph that happens to hold one entity (a
        // signal with one entity) has none, so its header stays plain text as it was when opened.
        onShowOriginatingEntity:
          entityIds.length > 1 || !d.entityType
            ? undefined
            : buildShowEntityCallback(api, {
                entityType: d.entityType,
                entityName: label,
                entityId: firstEntityId,
                scopeId: d.scopeId,
                mode: d.mode,
              }),
      });
      break;
    }
    case 'entityResolution': {
      const d = descriptor as EntityResolutionDescriptor;
      api.openEntityResolution({
        entityId: d.entityId,
        entityType: d.entityType as EntityType,
        entityName: d.entityName,
        scopeId: d.scopeId,
        mode: d.mode,
        ...originParams,
        onShowEntity: buildShowEntityCallback(api, {
          entityType: d.entityType,
          entityName: d.entityName,
          entityId: d.entityId,
          scopeId: d.scopeId,
          mode: d.mode,
        }),
      });
      break;
    }
    case 'entityEntraInsights': {
      const d = descriptor as EntityEntraInsightsDescriptor;
      // ManagedUserHit can be constructed directly from stored {_id, _index} — no async fetch needed.
      // The EntraInsights component fetches the full fields lazily from within.
      const managedUser: ManagedUserHit = {
        _id: d.managedUserId,
        _index: d.managedUserIndex,
      };
      api.openEntityEntraInsights({ managedUser, value: d.value, ...originParams });
      break;
    }
    case 'entityOktaInsights': {
      const d = descriptor as EntityOktaInsightsDescriptor;
      const managedUser: ManagedUserHit = {
        _id: d.managedUserId,
        _index: d.managedUserIndex,
      };
      api.openEntityOktaInsights({ managedUser, value: d.value, ...originParams });
      break;
    }

    // --- Network / Rule ---
    case 'network': {
      const { ip, flowTarget } = descriptor as NetworkDescriptor;
      api.openNetworkFlyout({
        ip,
        flowTarget: flowTarget as FlowTargetSourceDest,
        ...originParams,
      });
      break;
    }
    case 'rule': {
      const { ruleId } = descriptor as RuleDescriptor;
      api.openRuleFlyout({
        ruleId,
        ...originParams,
      });
      break;
    }

    // --- IOC ---
    case 'ioc': {
      if (ctx.iocIndicator) {
        api.openIocFlyout({ indicator: ctx.iocIndicator, ...originParams });
      }
      // If indicator could not be fetched: skip rather than open with empty data.
      break;
    }

    // --- CSP ---
    case 'cspMisconfiguration': {
      const { resourceId, ruleId } = descriptor as CspMisconfigurationDescriptor;
      api.openMisconfigurationFinding({ resourceId, ruleId, ...originParams });
      break;
    }
    case 'cspVulnerability': {
      const d = descriptor as CspVulnerabilityDescriptor;
      api.openVulnerabilityFinding({
        vulnerabilityId: d.vulnerabilityId,
        resourceId: d.resourceId,
        packageName: d.packageName,
        packageVersion: d.packageVersion,
        eventId: d.eventId,
        ...originParams,
      });
      break;
    }
  }
};

/**
 * Open a descriptor as the second/child flyout (session = 'inherit').
 * For kinds that have an explicit `...AsChild` method, that is used.
 * For tool kinds (which are always 'start') the same method is used as for `openDescriptorAsStart`.
 *
 * Exported for reuse by `useLegacyFlyoutUrlInterop`.
 */
export const openDescriptorAsChild = (
  descriptor: FlyoutDescriptor,
  ctx: RestoreContext,
  api: FlyoutApi,
  originOverride?: FlyoutOrigin
): void => {
  const { kind } = descriptor;
  const origin = originOverride ?? descriptor.origin;
  const originParams = origin ? { origin } : {};
  // Read the descriptor's own origin, not the restore override: a cold restore carries none
  // (default entry point), while a view opened from the AI chat attachment carries its origin.
  const graphEntryPoint = getGraphEntryPointFromOrigin(descriptor.origin);

  switch (kind) {
    // Main flyouts that have an explicit AsChild variant
    case 'document': {
      const { documentId, indexName } = descriptor as DocumentDescriptor;
      api.openDocumentFlyoutFromIndexAsChild({ documentId, indexName, ...originParams });
      break;
    }
    case 'documentFromPattern': {
      // No AsChild variant exists — open as main (best-effort fallback)
      const { documentId, indexName } = descriptor as DocumentFromPatternDescriptor;
      api.openDocumentFlyoutFromPattern({ documentId, indexName, ...originParams });
      break;
    }
    case 'attack': {
      const { attackId, indexName } = descriptor as AttackDescriptor;
      api.openAttackFlyoutAsChild({ attackId, indexName, ...originParams });
      break;
    }
    case 'host': {
      const { hostName, entityId, scopeId, mode } = descriptor as HostDescriptor;
      api.openHostFlyoutAsChild({
        hostName,
        entityId,
        scopeId,
        mode,
        ...originParams,
        graphEntryPoint,
      });
      break;
    }
    case 'user': {
      const { userName, entityId, scopeId, mode } = descriptor as UserDescriptor;
      api.openUserFlyoutAsChild({
        userName,
        entityId,
        scopeId,
        mode,
        ...originParams,
        graphEntryPoint,
      });
      break;
    }
    case 'service': {
      const { serviceName, entityId, scopeId, mode } = descriptor as ServiceDescriptor;
      api.openServiceFlyoutAsChild({
        serviceName,
        entityId,
        scopeId,
        mode,
        ...originParams,
        graphEntryPoint,
      });
      break;
    }
    case 'genericEntity': {
      const { scopeId, entityId, entityDocId } = descriptor as GenericEntityDescriptor;
      if (!entityId && !entityDocId) break;
      const idProps =
        entityId && entityDocId
          ? { entityId, entityDocId }
          : entityId
            ? { entityId }
            : { entityDocId: entityDocId as string };
      api.openGenericEntityFlyoutAsChild({ scopeId, ...idProps, ...originParams });
      break;
    }
    case 'network': {
      const { ip, flowTarget } = descriptor as NetworkDescriptor;
      api.openNetworkFlyoutAsChild({
        ip,
        flowTarget: flowTarget as FlowTargetSourceDest,
        ...originParams,
      });
      break;
    }
    case 'rule': {
      const { ruleId } = descriptor as RuleDescriptor;
      api.openRuleFlyoutAsChild({ ruleId, ...originParams });
      break;
    }
    case 'ioc': {
      if (ctx.iocIndicator) {
        api.openIocFlyoutAsChild({ indicator: ctx.iocIndicator, ...originParams });
      }
      break;
    }
    case 'cspMisconfiguration': {
      const { resourceId, ruleId } = descriptor as CspMisconfigurationDescriptor;
      api.openMisconfigurationFindingAsChild({ resourceId, ruleId, ...originParams });
      break;
    }
    case 'cspVulnerability': {
      const d = descriptor as CspVulnerabilityDescriptor;
      api.openVulnerabilityFindingAsChild({
        vulnerabilityId: d.vulnerabilityId,
        resourceId: d.resourceId,
        packageName: d.packageName,
        packageVersion: d.packageVersion,
        eventId: d.eventId,
        ...originParams,
      });
      break;
    }

    // Tool kinds and everything else: re-use the 'start' path (tools have no child variants).
    default:
      openDescriptorAsStart(descriptor, ctx, api, originOverride);
      break;
  }
};

// ---------------------------------------------------------------------------
// Public hook
// ---------------------------------------------------------------------------

/**
 * Restore hook: on mount, reads the `flyoutV2` (or `flyoutV2Timeline`) URL param, resolves any
 * `{id, index}` back to a DataTableRecord (for document/attack tool descriptors) or Indicator
 * (for IOC descriptors), then replays the ordered array via `useFlyoutApi()` — first entry with
 * session `'start'`, second entry via the `...AsChild` (`'inherit'`) form so both the tool and
 * its child reopen.
 *
 * Also handles same-app deep links while Security stays mounted (Like from Agent Builder redirects):
 *  - `history.listen` opens when an external navigation writes a new `flyoutV2` value
 *  - writer self-updates are ignored via {@link consumeFlyoutV2UrlWrite}
 *  - unrelated `history.replace` that preserves the initial URL stack is ignored until that
 *    stack has been opened (after any required fetches)
 *
 * The initial URL stack is opened at most once; same-app opens
 * may fire whenever the URL changes to a different descriptor chain.
 *
 * Mount this hook in the Security Solution app shell, analogous to `useUrlState()` in
 * `app/home/index.tsx`. The `useFlyoutApi()` contract requires the Redux store, router, and
 * Kibana services that the app shell provides.
 */
export const useFlyoutV2RestoreFromUrl = (urlParamKey: string): void => {
  const history = useHistory();
  const flyoutApi = useFlyoutApi();
  // The deferred restore open must use the latest API: on the first render `useIsInSecurityApp`
  // has not resolved yet, so that render's API carries Discover's history key, whose flyouts never
  // write the URL param. A descriptor that needs no fetch restores right on that first render.
  const flyoutApiRef = useRef(flyoutApi);
  const hasRestoredRef = useRef(false);

  useEffect(() => {
    flyoutApiRef.current = flyoutApi;
  }, [flyoutApi]);

  // Read URL param exactly once (useState initializer runs on the first render only).
  // Rule preview documents are stored in a transient index that no longer exists after the page
  // is reloaded, so attempting to restore them reproduces the "Cannot find document" error.
  // Drop descriptors whose indexName is a preview index before restoring.
  const [descriptors] = useState<FlyoutV2UrlParamValue | null>(() => {
    const raw = new URLSearchParams(history.location.search).get(urlParamKey);
    const decoded = decodeFlyoutV2UrlParam(raw);
    if (!decoded) return null;
    const filtered = decoded.filter(
      (d) =>
        !(
          'indexName' in d && (d as { indexName: string }).indexName.includes(DEFAULT_PREVIEW_INDEX)
        )
    ) as FlyoutV2UrlParamValue;
    return filtered.length > 0 ? filtered : null;
  });

  // Seeded from the initial URL so history.listen can ignore unrelated replaces of the same stack
  // while we are still fetching data needed to open it (empty-context opens would flash the wrong flyout).
  const lastOpenedStackRef = useRef<FlyoutV2UrlParamValue | null>(descriptors);

  // Detect a malformed param (raw present but decode failed) to strip it.
  const [isMalformed] = useState<boolean>(() => {
    const raw = new URLSearchParams(history.location.search).get(urlParamKey);
    return raw != null && decodeFlyoutV2UrlParam(raw) === null;
  });

  // Same-app opens: react to external flyoutV2 URL writes while Security stays mounted.
  useEffect(() => {
    let pendingOpen: ReturnType<typeof setTimeout> | undefined;

    const openFromExternalNavigation = (next: FlyoutV2UrlParamValue): void => {
      if (areSameFlyoutV2Descriptors(next, lastOpenedStackRef.current)) return;
      lastOpenedStackRef.current = next;
      const [first, second] = next;
      clearTimeout(pendingOpen);
      pendingOpen = setTimeout(() => {
        openDescriptorAsStart(first, {}, flyoutApi);
        if (second) {
          openDescriptorAsChild(second, {}, flyoutApi);
        }
      }, 0);
    };

    const unlistenHistory = history.listen((location) => {
      const wasSelfWrite = consumeFlyoutV2UrlWrite(urlParamKey);
      const encodedParam = new URLSearchParams(location.search).get(urlParamKey);

      if (encodedParam == null) {
        // Param gone (flyout closed). Reset so the same stack can open again later.
        // Also runs for writer closes — otherwise the next deep link looks like a duplicate.
        lastOpenedStackRef.current = null;
        return;
      }

      const next = decodeFlyoutV2UrlParam(encodedParam);
      if (!next?.length) return;

      if (wasSelfWrite) {
        // Writer already opened/updated the flyout; record the stack but do not open again.
        lastOpenedStackRef.current = next;
        return;
      }

      // Same stack as on page load, and that open has not finished yet — do not open here
      // with empty context; the effect that resolves doc/attack hits will open it.
      if (descriptors && !hasRestoredRef.current && areSameFlyoutV2Descriptors(next, descriptors)) {
        lastOpenedStackRef.current = next;
        return;
      }

      openFromExternalNavigation(next);
    });

    return () => {
      unlistenHistory();
      clearTimeout(pendingOpen);
    };
  }, [descriptors, flyoutApi, history, urlParamKey]);

  // Strip malformed param once on mount.
  useEffect(() => {
    if (!isMalformed) return;
    const params = new URLSearchParams(history.location.search);
    params.delete(urlParamKey);
    const search = params.toString();
    history.replace({ ...history.location, search: search ? `?${search}` : '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // intentionally empty — run once on mount

  // -----------------------------------------------------------------------
  // Identify which async fetches are needed
  // -----------------------------------------------------------------------

  const docFetchDescriptor = useMemo(
    () => descriptors?.find((d) => NEEDS_DOC_HIT.has(d.kind)) ?? null,
    [descriptors]
  );

  const attackFetchDescriptor = useMemo(
    () => descriptors?.find((d) => NEEDS_ATTACK_HIT.has(d.kind)) ?? null,
    [descriptors]
  );

  const iocDescriptor = useMemo((): IocDescriptor | null => {
    const found = descriptors?.find((d) => d.kind === 'ioc');
    return found ? (found as IocDescriptor) : null;
  }, [descriptors]);

  // -----------------------------------------------------------------------
  // Data fetching (hooks always called; skip controls actual execution)
  // -----------------------------------------------------------------------

  const { dataView, status: dataViewStatus } = useDataView(PageScope.default);
  const dataViewReady = dataViewStatus === 'ready';

  // The attack discovery alerts backing index (e.g.
  // `.internal.alerts-security.attack.discovery.alerts-default-000001`) is not part of the
  // PageScope.default data view's index pattern, so searching for it against that data view
  // (below) finds nothing. The live attack flyout resolves its hit against the dedicated
  // PageScope.attacks data view (see `useAttackDetails`) — use the same one here.
  const { dataView: attackDataView, status: attackDataViewStatus } = useDataView(PageScope.attacks);
  const attackDataViewReady = attackDataViewStatus === 'ready';

  // Resolve each document / attack / indicator by id+index using the SAME single-document search
  // (`useEsDocSearch`) that the document flyout itself uses.
  //
  // We deliberately do NOT use `useTimelineEventsDetails` here: that is the timeline events-details
  // *search strategy*, intended for a broad index *pattern*, and it returns no hit for a concrete
  // alerts backing index (e.g. `.internal.alerts-security.alerts-default-000001`) at restore time.
  // Relying on it made a restored tool flyout (analyzer, session view, ...) fall back to the
  // document main flyout on refresh, because `ctx.docHit` was never resolved.
  const docEventId = (docFetchDescriptor as { documentId?: string } | null)?.documentId ?? '';
  const docIndexName = (docFetchDescriptor as { indexName?: string } | null)?.indexName ?? '';
  const [docRequestState, docHitRecord] = useEsDocSearch({
    id: docEventId,
    index: docIndexName,
    dataView,
    skip: !docFetchDescriptor || !dataViewReady || !docEventId || !docIndexName,
  });

  const attackEventId =
    (attackFetchDescriptor as AttackCorrelationsDescriptor | AttackEntitiesDescriptor | null)
      ?.attackId ?? '';
  const attackIndexName =
    (attackFetchDescriptor as AttackCorrelationsDescriptor | AttackEntitiesDescriptor | null)
      ?.indexName ?? '';
  const [attackRequestState, attackHitRecord] = useEsDocSearch({
    id: attackEventId,
    index: attackIndexName,
    dataView: attackDataView,
    skip: !attackFetchDescriptor || !attackDataViewReady || !attackEventId || !attackIndexName,
  });

  const iocEventId = iocDescriptor?.indicatorId ?? '';
  const iocIndexName = iocDescriptor?.indicatorIndex ?? '';
  const [iocRequestState, iocHitRecord] = useEsDocSearch({
    id: iocEventId,
    index: iocIndexName,
    dataView,
    skip: !iocDescriptor || !dataViewReady || !iocEventId || !iocIndexName,
  });

  // -----------------------------------------------------------------------
  // Restore effect
  // -----------------------------------------------------------------------

  useEffect(() => {
    if (hasRestoredRef.current || !descriptors) return;

    // Wait for the relevant data view(s) to be ready before any fetch-dependent restore.
    const needsDefaultDataView = !!docFetchDescriptor || !!iocDescriptor;
    if (needsDefaultDataView && !dataViewReady) return;
    if (attackFetchDescriptor && !attackDataViewReady) return;

    // A needed fetch is "settled" once `useEsDocSearch` resolves: Found WITH a record, or a terminal
    // NotFound/Error state. `Found` with a null record is the transient initial state of a skipped
    // search, so we require a non-null record for the Found case (otherwise we would commit before
    // the fetch actually ran and fall back to the wrong flyout).
    const isSettled = (
      hasDescriptor: boolean,
      state: ElasticRequestState,
      record: DataTableRecord | null
    ): boolean =>
      !hasDescriptor ||
      (state === ElasticRequestState.Found && !!record) ||
      state === ElasticRequestState.NotFound ||
      state === ElasticRequestState.Error ||
      state === ElasticRequestState.NotFoundDataView;

    if (!isSettled(!!docFetchDescriptor, docRequestState, docHitRecord)) return;
    if (!isSettled(!!attackFetchDescriptor, attackRequestState, attackHitRecord)) return;
    if (!isSettled(!!iocDescriptor, iocRequestState, iocHitRecord)) return;

    // All required fetches are done. Mark restored before setTimeout so a fast
    // double-render cannot trigger a second open.
    hasRestoredRef.current = true;
    // Same as history.listen: remember what we opened so the writer's URL rewrite does not reopen it.
    lastOpenedStackRef.current = descriptors;

    // Build resolved context. `useEsDocSearch` already returns `DataTableRecord`s.
    const docHit = docHitRecord ?? undefined;
    const attackHit = attackHitRecord ?? undefined;
    const iocIndicator = iocHitRecord ? recordToIndicator(iocHitRecord) : undefined;

    const ctx: RestoreContext = { docHit, attackHit, iocIndicator };
    const [first, second] = descriptors;

    // Defer to a macrotask to avoid z-index ordering races with Timeline restore, which also
    // fires on mount and claims its slot in the same render cycle.
    setTimeout(() => {
      const { current: api } = flyoutApiRef;
      openDescriptorAsStart(first, ctx, api, FLYOUT_ORIGIN.URL_RESTORE);
      if (second) {
        openDescriptorAsChild(second, ctx, api, FLYOUT_ORIGIN.URL_RESTORE);
      }
    }, 0);
  }, [
    descriptors,
    docFetchDescriptor,
    attackFetchDescriptor,
    iocDescriptor,
    dataViewReady,
    attackDataViewReady,
    docRequestState,
    docHitRecord,
    attackRequestState,
    attackHitRecord,
    iocRequestState,
    iocHitRecord,
  ]);
};

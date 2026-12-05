/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useState } from 'react';
import type { Edge, Node } from '@xyflow/react';
import { useEuiTheme } from '@elastic/eui';
import {
  NODE_LABEL_WIDTH,
  NODE_WIDTH,
} from '@kbn/cloud-security-posture-graph/src/components/node/styles';
import { getEntityExpandItems } from '@kbn/cloud-security-posture-graph/src/components/popovers/node_expand/get_entity_expand_items';
import type { NodeToolbarItem } from '@kbn/cloud-security-posture-graph/src/components/types';
import entityActionsIcon from '@kbn/cloud-security-posture-graph/src/assets/icons/entity_actions.svg';
import entityActionsDarkIcon from '@kbn/cloud-security-posture-graph/src/assets/icons/entity_actions_dark.svg';
import { useInvestigateInTimeline } from '../../../../common/hooks/timeline/use_investigate_in_timeline';
import { useFlyoutApi } from '../../../../flyout_v2/use_flyout_api';
import { FLYOUT_ORIGIN } from '../../../../common/lib/telemetry';
import { ACTIVITY_TAB_ID } from '../../../../flyout/entity_details/shared/hooks/use_entity_panel_tabs';
import type { EntityType } from '../../../../../common/entity_analytics/types';
import { getEntityAnalyticsNewHomeScopeId } from '../../../common/scope_time_ranges';
import { EntityIconByType } from '../../../components/entity_store/entity_icon_by_type';
import { getIdentityKql } from '../../../pages/entity_analytics_overview_page';
import {
  CARD_H,
  LABEL_OFFSET,
  SOURCE_LABEL,
  TYPE_LABEL,
  edgeData,
  type UseSpotlightLayout,
} from '../../../pages/risk_landscape/spotlight_canvas';
import { CARD_WIDTH, HERO_WIDTH } from '../../../pages/risk_landscape/spotlight_nodes';
import type { AlertSeverity } from '../../../pages/risk_landscape/use_entity_alert_groups';
import { getAttacks, getInvestigationCount } from './attacks_data';
import { useEntityAlerts } from './use_entity_alerts';
import { ALERT_ITEM_HEIGHT } from './nodes';
import { getEntityLayers, getEntityMetadata, getEventLayers } from './layers_data';
import type { NodeToolbarAction } from './node_toolbar';
import expandAllIcon from './expand_all_alerts.svg';
import expandAllDarkIcon from './expand_all_alerts_dark.svg';

const SCOPE_ID = getEntityAnalyticsNewHomeScopeId('24h');

/** The entity took part in these alerts, attacks and investigations; it did not necessarily cause them. */
const APPEARS_IN = 'Appears in';
const RESOLVED_TO = 'Resolved to';
const TOP_ALERTS = 10;

const GAP = 48;
const PILL_H = 20;
const ALERT_ROW_GAP = 8;
/** Between cards in a column: room for the hover actions that show above each card. */
const ROW_GAP = 48;
const LEFT_PILL_X = NODE_WIDTH + GAP;
const HERO_X = LEFT_PILL_X + NODE_LABEL_WIDTH + GAP;
const PILL_X = HERO_X + HERO_WIDTH + GAP;
const RIGHT_X = PILL_X + NODE_LABEL_WIDTH + GAP;
const ALERT_ITEM_X = RIGHT_X + CARD_WIDTH + GAP * 2;

type Expansion = 'none' | 'top' | 'all';

/** Data sources by their full names, as the Data source layer shows them on every card. */
const withSourceNames = <T extends { sources: string[] }>(entity: T): T => ({
  ...entity,
  sources: entity.sources.map((source) => SOURCE_LABEL[source] ?? source),
});

const quote = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * The hover actions of the Graph's entity nodes: same icons, labels and order. In the spotlight
 * the relationships are always on screen, and the two "actions" filters have nothing to filter yet.
 */
const entityToolbar = ({
  nodeId,
  isDarkMode,
  isSpotlighted = false,
  onShowRelationships,
  onShowRelatedEvents,
  onShowDetails,
}: {
  nodeId: string;
  isDarkMode: boolean;
  isSpotlighted?: boolean;
  onShowRelationships?: () => void;
  onShowRelatedEvents: () => void;
  onShowDetails: () => void;
}): NodeToolbarItem[] =>
  getEntityExpandItems({
    nodeId,
    isDarkMode,
    isInitialEntity: isSpotlighted,
    shouldRender: {
      showEntityRelationships: true,
      showActionsByEntity: true,
      showActionsOnEntity: true,
      showRelatedEvents: true,
      showEntityDetails: true,
    },
    showEntityRelationshipsDisabled: !onShowRelationships,
    toggleEntityRelationships: () => onShowRelationships?.(),
    entityFilterActions: {
      toggleEntityFilter: () => {},
      isEntityFilterActive: () => false,
      toggleRelatedEvents: onShowRelatedEvents,
      isRelatedEventsActive: () => false,
    },
    onShowEntityDetails: onShowDetails,
  }).flatMap((item) =>
    item.type === 'item'
      ? [
          {
            iconType: item.iconType,
            label: item.label,
            onClick: item.onClick,
            disabled: item.disabled,
            testSubject: item.testSubject,
            toolTipText: item.toolTipText,
          },
        ]
      : []
  );

const pill = (id: string, label: string, x: number, centerY: number): Node => ({
  id,
  type: 'relationship',
  position: { x, y: Math.round(centerY - PILL_H / 2) },
  selectable: false,
  data: { id, kind: 'relationship', label, ...getEventLayers(id) },
});

const edge = (source: string, target: string, sourceKind: string, targetKind: string): Edge => ({
  id: `${source}->${target}`,
  source,
  sourceHandle: 'out',
  target,
  targetHandle: 'in',
  data: edgeData(sourceKind, targetKind),
});

/**
 * v.1 of the spotlight:
 * - the records the entity resolves from are entity nodes joined by "Resolved to", as in the Graph;
 * - every entity node has the Graph's hover actions;
 * - alerts, attacks and investigations hang off one "Appears in" connector as cards of one
 *   line: their counts, and for the alerts a bar of their severities;
 * - the alerts expand into single alerts from hover actions on the Alerts card;
 * - "Investigate activity" on the spotlighted entity opens its flyout on the Activity tab;
 * - pinning the spotlighted entity to the side menu is the last of its hover actions;
 * - entity nodes and connectors carry the metadata the Graph's Layers show, and the columns make
 *   room for the entity cards as they grow with it;
 * - entity cards name the entity's type under its name, without its data sources (a layer);
 * - the spotlighted entity's card is flat, calls its score "Risk score" whatever it resolves from,
 *   and shows the metadata of all the entity layers in their layout.
 */
export const useLayoutV1: UseSpotlightLayout = (
  { entity, hero, connections, alerts, onSelect, onShowDetails },
  sizes
) => {
  const isDarkMode = useEuiTheme().colorMode === 'DARK';
  const { openEntityFlyout, openDocumentFlyoutFromIndex } = useFlyoutApi();
  const { investigateInTimeline } = useInvestigateInTimeline();

  const [expansion, setExpansion] = useState<Expansion>('none');
  useEffect(() => setExpansion('none'), [entity.id]);

  const euids = useMemo(() => entity.records.map(({ euid }) => euid), [entity]);
  const { data: alertItems } = useEntityAlerts(euids);
  const attacks = useMemo(() => getAttacks(entity), [entity]);
  const investigationCount = useMemo(() => getInvestigationCount(entity), [entity]);
  const severityCounts = useMemo(() => {
    const counts: Partial<Record<AlertSeverity, number>> = {};
    alertItems?.forEach(({ severity }) => {
      counts[severity] = (counts[severity] ?? 0) + 1;
    });
    return counts;
  }, [alertItems]);

  return useMemo(() => {
    const heroH = sizes.hero ?? 620;
    const nodes: Node[] = [];
    const edges: Edge[] = [];
    const showEvents = (query?: string) => {
      if (query) investigateInTimeline({ query: { query, language: 'kuery' } });
    };

    const heroMetadata = getEntityMetadata(withSourceNames(entity));

    // ---------- The spotlighted entity ----------
    nodes.push({
      id: 'hero',
      type: 'hero',
      position: { x: HERO_X, y: 0 },
      data: {
        ...hero,
        entity,
        investigateButton: {
          label: 'Investigate activity',
          iconType: 'magnify',
          fill: false,
          onClick: () =>
            openEntityFlyout({
              entityId: entity.id,
              entityName: entity.name,
              engineType: entity.type,
              scopeId: SCOPE_ID,
              contextID: SCOPE_ID,
              origin: FLYOUT_ORIGIN.ENTITIES_TABLE,
              mode: 'resolved',
              initialTabId: ACTIVITY_TAB_ID,
            }),
        },
        hidePinButton: true,
        hideShadow: true,
        hideSources: true,
        riskLabel: 'Risk score',
        metadata: heroMetadata,
        toolbarItems: [
          ...entityToolbar({
            nodeId: 'hero',
            isDarkMode,
            isSpotlighted: true,
            onShowRelatedEvents: hero.onInvestigate,
            onShowDetails: hero.onOpen,
          }),
          // Same icon and colour as the pin of an All entities row: filled when pinned, never blue.
          {
            iconType: hero.isPinned ? 'pinFilled' : 'pin',
            label: hero.isPinned ? 'Unpin from side menu' : 'Pin to side menu',
            onClick: hero.onTogglePin,
            testSubject: 'eaSpotlightTogglePin',
          },
        ],
      },
    });

    // ---------- Left: the records that resolve to it ----------
    const aliases = entity.records.filter(({ euid }) => euid !== entity.id);
    const recordHeights = aliases.map(({ id }) => sizes[`record:${id}`] ?? CARD_H);
    const leftH =
      recordHeights.reduce((sum, height) => sum + height, 0) + ROW_GAP * (aliases.length - 1);
    let recordY = Math.round(heroH / 2 - leftH / 2);
    aliases.forEach((record, i) => {
      const id = `record:${record.id}`;
      const pillId = `pill:${id}`;
      const y = recordY;
      recordY += recordHeights[i] + ROW_GAP;
      const openRecord = () =>
        openEntityFlyout({
          entityId: record.euid,
          entityName: record.name,
          engineType: entity.type,
          scopeId: SCOPE_ID,
          contextID: SCOPE_ID,
          origin: FLYOUT_ORIGIN.ENTITIES_TABLE,
          mode: 'single',
        });
      const toolbarItems = entityToolbar({
        nodeId: id,
        isDarkMode,
        onShowRelatedEvents: () => showEvents(`${entity.type}.name: ${quote(record.name)}`),
        onShowDetails: openRecord,
      });
      nodes.push({
        id,
        type: 'entity',
        position: { x: 0, y },
        data: {
          id,
          kind: 'entity',
          label: record.name,
          tag: TYPE_LABEL[entity.type],
          icon: EntityIconByType[entity.type as EntityType],
          color: 'primary',
          riskScore: { min: record.risk, max: record.risk },
          interactive: true,
          nodeClick: openRecord,
          toolbarItemsFn: () => toolbarItems,
          ...getEntityLayers({
            id: record.euid,
            name: record.name,
            type: entity.type,
            sources: [SOURCE_LABEL[record.source] ?? record.source],
            criticality: entity.criticality,
            watchlists: entity.watchlists,
            subType: heroMetadata.subType,
          }),
        },
      });
      nodes.push(pill(pillId, RESOLVED_TO, LEFT_PILL_X, y + recordHeights[i] / 2));
      edges.push(edge(id, pillId, 'entity', 'relationship'), edge(pillId, 'hero', 'relationship', 'entity'));
    });

    // ---------- Right: what it appears in, then the entities it connects to ----------
    interface Target {
      id: string;
      height: number;
      node: Omit<Node, 'position'>;
    }
    const groups: Array<{ key: string; label: string; targets: Target[] }> = [];

    const appearsIn: Target[] = [];
    if (alerts && alerts.total > 0) {
      const toggle = (next: Expansion) => () =>
        setExpansion((current) => (current === next ? 'none' : next));
      const alertsToolbar: NodeToolbarAction[] = [
        {
          iconType: isDarkMode ? entityActionsDarkIcon : entityActionsIcon,
          label: expansion === 'top' ? `Collapse top ${TOP_ALERTS} alerts` : `Expand top ${TOP_ALERTS} alerts`,
          isActive: expansion === 'top',
          onClick: toggle('top'),
          testSubject: 'eaSpotlightExpandTopAlerts',
        },
        {
          iconType: isDarkMode ? expandAllDarkIcon : expandAllIcon,
          label: expansion === 'all' ? 'Collapse all alerts' : 'Expand all alerts',
          isActive: expansion === 'all',
          onClick: toggle('all'),
          testSubject: 'eaSpotlightExpandAllAlerts',
        },
      ];
      appearsIn.push({
        id: 'alerts',
        height: sizes.alerts ?? CARD_H,
        node: {
          id: 'alerts',
          type: 'alerts',
          data: { ...alerts, severityCounts, toolbarItems: alertsToolbar },
        },
      });
    }
    if (attacks.length) {
      appearsIn.push({
        id: 'attacks',
        height: sizes.attacks ?? CARD_H,
        node: { id: 'attacks', type: 'attacks', data: { attacks } },
      });
    }
    if (investigationCount) {
      appearsIn.push({
        id: 'investigations',
        // Its header's 60px and its borders; the canvas does not measure this card.
        height: CARD_H + 2,
        node: {
          id: 'investigations',
          type: 'investigations',
          // Nothing to click yet.
          selectable: false,
          data: { count: investigationCount },
        },
      });
    }
    if (appearsIn.length) groups.push({ key: 'appearsIn', label: APPEARS_IN, targets: appearsIn });

    connections.forEach(({ entity: other, label }) => {
      const id = `entity:${other.id}`;
      const toolbarItems = entityToolbar({
        nodeId: id,
        isDarkMode,
        onShowRelationships: () => onSelect(other),
        onShowRelatedEvents: () => showEvents(getIdentityKql(other.identityDoc)),
        onShowDetails: () => onShowDetails(other),
      });
      groups.push({
        key: id,
        label,
        targets: [
          {
            id,
            height: sizes[id] ?? CARD_H,
            node: {
              id,
              type: 'entity',
              data: {
                id,
                kind: 'entity',
                label: other.name,
                tag: TYPE_LABEL[other.type],
                icon: EntityIconByType[other.type as EntityType],
                color: 'primary',
                riskScore:
                  other.level === 'Unknown' ? undefined : { min: other.risk, max: other.risk },
                interactive: true,
                nodeClick: () => onSelect(other),
                toolbarItemsFn: () => toolbarItems,
                ...getEntityLayers(withSourceNames(other)),
              },
            },
          },
        ],
      });
    });

    const heightOf = (targets: Target[]) =>
      targets.reduce((sum, { height }) => sum + height, 0) + ROW_GAP * (targets.length - 1);
    const rightH =
      groups.reduce((sum, { targets }) => sum + heightOf(targets), 0) +
      ROW_GAP * (groups.length - 1);
    let y = Math.round(heroH / 2 - Math.max(rightH, CARD_H) / 2);
    if (!groups.length) {
      nodes.push({
        id: 'label:right',
        type: 'columnLabel',
        position: { x: RIGHT_X, y: y - LABEL_OFFSET },
        data: { label: 'No connections in the last 24 hours' },
        selectable: false,
      });
    }

    let alertsCenterY: number | undefined;
    groups.forEach(({ key, label, targets }) => {
      const pillId = `pill:${key}`;
      const height = heightOf(targets);
      nodes.push(pill(pillId, label, PILL_X, y + height / 2));
      edges.push(edge('hero', pillId, 'entity', 'relationship'));
      let targetY = y;
      targets.forEach((target) => {
        nodes.push({ ...target.node, position: { x: RIGHT_X, y: targetY } } as Node);
        edges.push(edge(pillId, target.id, 'relationship', 'entity'));
        if (target.id === 'alerts') alertsCenterY = targetY + target.height / 2;
        targetY += target.height + ROW_GAP;
      });
      y += height + ROW_GAP;
    });

    // ---------- Far right: the alerts one by one, when expanded ----------
    if (expansion !== 'none' && alertItems?.length && alertsCenterY != null) {
      const shown = expansion === 'top' ? alertItems.slice(0, TOP_ALERTS) : alertItems;
      const pitch = ALERT_ITEM_HEIGHT + ALERT_ROW_GAP;
      const startY = Math.round(alertsCenterY - (shown.length * pitch - ALERT_ROW_GAP) / 2);
      shown.forEach((alert, i) => {
        const id = `alert:${alert.id}`;
        nodes.push({
          id,
          type: 'alertItem',
          position: { x: ALERT_ITEM_X, y: startY + i * pitch },
          selectable: false,
          data: {
            rule: alert.rule,
            severity: alert.severity,
            timestamp: alert.timestamp,
            onOpen: () =>
              openDocumentFlyoutFromIndex({
                documentId: alert.id,
                indexName: alert.index,
                title: `Alert: ${alert.rule}`,
              }),
          },
        });
        edges.push(edge('alerts', id, 'entity', 'entity'));
      });
    }

    return { nodes, edges };
  }, [
    entity,
    hero,
    connections,
    alerts,
    attacks,
    investigationCount,
    alertItems,
    severityCounts,
    expansion,
    sizes,
    isDarkMode,
    onSelect,
    onShowDetails,
    openEntityFlyout,
    openDocumentFlyoutFromIndex,
    investigateInTimeline,
  ]);
};

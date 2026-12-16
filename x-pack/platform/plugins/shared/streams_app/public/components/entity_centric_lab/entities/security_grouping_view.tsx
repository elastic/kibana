/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Security-approach table view — accordion-style grouping replicating
 * the look and feel of Security's Entity Analytics grouping (powered
 * by `@kbn/grouping`). Uses `EuiAccordion` with the same CSS class
 * names and styles so the result is visually identical, while keeping
 * the implementation simple (no ES aggregation adapter needed).
 *
 * Supports one, two, or three levels of grouping:
 *   - 1 field  → parent accordions, each containing a table
 *   - 2 fields → parent accordions with child accordions inside,
 *                 each child containing a table
 *   - 3 fields → parent → child → grandchild accordions, each
 *                 grandchild containing a table
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { Entity, EntityCategoryId } from './fake_entities';
import { AlertStatusBadge } from './alert_status_badge';
import { InventoryCollapsedColorGauge } from './grouped_grid_view';
import { entityTypeLogo } from './entity_type_logo';
import { EntityDataGridSection } from './entities_data_grid';
import type { K8sCellFilterTarget } from './k8s_inventory_cell_filter';
import { DEFAULT_LIST_DENSITY, type ListDensity } from './list_density';
import type { GroupByFieldDef } from './entity_group_by';
import { labThings } from '../lab_terminology';
import {
  KUBERNETES_FILTER_ALL,
  KUBERNETES_TYPE_CANONICAL_ORDER,
  kubernetesSubTypeDisplayLabel,
  KubernetesClusterFilter,
  KubernetesDeploymentFilter,
  KubernetesNamespaceFilter,
  KubernetesNodeFilter,
  filterKubernetesEntities,
  getKubernetesClusterNames,
  getKubernetesDeploymentNames,
  getKubernetesNamespaceNames,
  getKubernetesNodeNames,
} from './kubernetes_cluster_filter';
import {
  CLOUD_PROVIDER_FILTER_ALL,
  CloudProviderFilter,
  filterEntitiesByProvider,
} from './cloud_provider_filter';

// ---------------------------------------------------------------------------
// Bucket model
// ---------------------------------------------------------------------------

interface GroupBucket {
  readonly label: string;
  readonly entities: Entity[];
  readonly alertingCount: number;
  readonly category: EntityCategoryId;
  readonly children: GroupBucket[];
}

const buildBuckets = (
  entities: readonly Entity[],
  fields: readonly GroupByFieldDef[]
): GroupBucket[] => {
  if (fields.length === 0) return [];
  const primaryField = fields[0];
  const remainingFields = fields.slice(1);

  const map = new Map<string, Entity[]>();
  for (const entity of entities) {
    const label = primaryField.valueOf(entity);
    const list = map.get(label) ?? [];
    list.push(entity);
    map.set(label, list);
  }

  const order = primaryField.canonicalOrder;
  const entries = [...map.entries()];
  if (order) {
    const fallback = order.size;
    entries.sort((a, b) => {
      const posA = order.get(a[0]) ?? fallback;
      const posB = order.get(b[0]) ?? fallback;
      if (posA !== posB) return posA - posB;
      return a[0].localeCompare(b[0]);
    });
  } else {
    entries.sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  }
  return entries.map(([label, groupEntities]) => {
    const category = groupEntities[0]?.category ?? ('kubernetes' as EntityCategoryId);
    const children = remainingFields.length > 0 ? buildBuckets(groupEntities, remainingFields) : [];
    return {
      label,
      entities: groupEntities,
      alertingCount: groupEntities.filter((e) => e.alerts && e.alerts.active > 0).length,
      category,
      children,
    };
  });
};

/**
 * Sort buckets by the canonical Kubernetes sub-type order.
 * Handles both `subType` labels ("Pods") and `entity.type` labels ("K8s pod").
 */
const sortByK8sOrder = (buckets: GroupBucket[]): GroupBucket[] => {
  const fallback = KUBERNETES_TYPE_CANONICAL_ORDER.size;
  return [...buckets].sort((a, b) => {
    const posA = KUBERNETES_TYPE_CANONICAL_ORDER.get(a.label) ?? fallback;
    const posB = KUBERNETES_TYPE_CANONICAL_ORDER.get(b.label) ?? fallback;
    if (posA !== posB) return posA - posB;
    return a.label.localeCompare(b.label);
  });
};

// ---------------------------------------------------------------------------
// Styles — replicate @kbn/grouping's groupingContainerCss
// ---------------------------------------------------------------------------

const containerCss = (borderThin: string) => css`
  .groupingAccordionForm > .euiAccordion__childWrapper > .euiAccordion__children {
    margin-left: 8px;
    margin-right: 8px;
    border-left: ${borderThin};
    border-right: ${borderThin};
    border-bottom: ${borderThin};
    border-radius: 0 0 6px 6px;
  }
  .groupingAccordionForm > .euiAccordion__triggerWrapper {
    border-bottom: ${borderThin};
    border-left: ${borderThin};
    border-right: ${borderThin};
    border-radius: 6px;
    min-height: 48px;
    padding-left: 12px;
    padding-right: 12px;
  }
  .groupingAccordionForm {
    border-top: ${borderThin};
    border-bottom: none;
    border-radius: 6px;
  }
`;

const childAccordionCss = (rule: string) => css`
  .euiAccordion__triggerWrapper {
    min-height: 40px;
    padding-left: 12px;
    padding-right: 12px;
    border-bottom: ${rule};
  }
`;

const GroupLabel = ({
  label,
  heading,
  titleSize,
}: {
  label: string;
  heading: 'h4' | 'h5';
  titleSize: 'xs' | 'xxs';
}) => {
  const logo = entityTypeLogo(label);
  const title = heading === 'h4' ? <h4>{label}</h4> : <h5>{label}</h5>;
  if (!logo) {
    return <EuiTitle size={titleSize}>{title}</EuiTitle>;
  }
  return (
    <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiIcon type={logo} size="m" aria-hidden />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiTitle size={titleSize}>{title}</EuiTitle>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------

const AccordionBadges = ({
  entityCount,
  alertingCount,
  gauge,
}: {
  entityCount: number;
  alertingCount: number;
  /** Color-by bar, shown only while this section is collapsed. */
  gauge?: React.ReactNode;
}) => {
  const tooltip =
    alertingCount > 0
      ? i18n.translate('xpack.streams.entityCentricLab.securityGrouping.stats.alertsTooltip', {
          defaultMessage: '{count, plural, one {# entity} other {# entities}} with active alerts',
          values: { count: alertingCount },
        })
      : undefined;
  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiText size="xs">
              {i18n.translate(
                'xpack.streams.entityCentricLab.securityGrouping.stats.resourcesLabel',
                {
                  defaultMessage: 'Entities:',
                }
              )}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiBadge color="hollow">{entityCount.toLocaleString()}</EuiBadge>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <span style={{ borderLeft: '1px solid #D3DAE6', height: 16, display: 'inline-block' }} />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiText size="xs">
              {i18n.translate(
                'xpack.streams.entityCentricLab.securityGrouping.stats.resourcesWithAlertsLabel',
                {
                  defaultMessage: 'With active alerts:',
                }
              )}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <AlertStatusBadge
              color={alertingCount > 0 ? 'danger' : 'hollow'}
              iconType={alertingCount > 0 ? 'bell' : undefined}
              label={alertingCount.toLocaleString()}
              tooltip={tooltip}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlexItem>
      {gauge}
    </EuiFlexGroup>
  );
};

// ---------------------------------------------------------------------------
// Child (level-2) accordion — e.g. "K8s pod" inside "Kubernetes"
// ---------------------------------------------------------------------------

const ChildAccordion = ({
  bucket,
  parentIndex,
  childIndex,
  onSelectEntity,
  onSelectEntityAlerts,
  refreshTick,
  density,
  onK8sCellFilter,
}: {
  bucket: GroupBucket;
  parentIndex: number;
  childIndex: number;
  onSelectEntity: (entityName: string) => void;
  onSelectEntityAlerts?: (entityName: string) => void;
  refreshTick?: number;
  density: ListDensity;
  onK8sCellFilter?: (args: {
    readonly entity: Entity;
    readonly target: K8sCellFilterTarget;
  }) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(true);
  const accordionId = useGeneratedHtmlId({
    prefix: 'securityGroupingChild',
    suffix: `${parentIndex}-${childIndex}`,
  });

  const hasGrandchildren = bucket.children.length > 0;

  return (
    <EuiAccordion
      id={accordionId}
      initialIsOpen
      onToggle={setIsOpen}
      buttonContent={<GroupLabel label={bucket.label} heading="h5" titleSize="xxs" />}
      extraAction={
        <AccordionBadges
          entityCount={bucket.entities.length}
          alertingCount={bucket.alertingCount}
          gauge={
            !isOpen && !hasGrandchildren ? (
              <InventoryCollapsedColorGauge
                entities={bucket.entities}
                refreshTick={refreshTick}
                paletteEnabled
              />
            ) : null
          }
        />
      }
      paddingSize="s"
      css={childAccordionCss(euiTheme.border.thin)}
      data-test-subj={`securityGrouping-child-${parentIndex}-${childIndex}`}
    >
      {hasGrandchildren ? (
        <>
          {bucket.children.map((grandchild, gcIndex) => (
            <React.Fragment key={grandchild.label}>
              {gcIndex > 0 ? <EuiSpacer size="xs" /> : null}
              <ChildAccordion
                bucket={grandchild}
                parentIndex={parentIndex}
                childIndex={gcIndex}
                onSelectEntity={onSelectEntity}
                onSelectEntityAlerts={onSelectEntityAlerts}
                refreshTick={refreshTick}
                density={density}
                onK8sCellFilter={onK8sCellFilter}
              />
            </React.Fragment>
          ))}
        </>
      ) : (
        <EntityDataGridSection
          category={bucket.category}
          nested
          borderless
          rows={bucket.entities}
          onSelectEntity={onSelectEntity}
          onSelectEntityAlerts={onSelectEntityAlerts}
          refreshTick={refreshTick}
          density={density}
          onK8sCellFilter={onK8sCellFilter}
        />
      )}
    </EuiAccordion>
  );
};

// ---------------------------------------------------------------------------
// Top-level (level-1) accordion — e.g. "Kubernetes"
// ---------------------------------------------------------------------------

const GroupAccordion = ({
  bucket,
  index,
  onSelectEntity,
  onSelectEntityAlerts,
  refreshTick,
  density,
  showTypeColumn = false,
  onK8sCellFilter,
}: {
  bucket: GroupBucket;
  index: number;
  onSelectEntity: (entityName: string) => void;
  onSelectEntityAlerts?: (entityName: string) => void;
  refreshTick?: number;
  density: ListDensity;
  /** Entity category is the only group-by field, so each table needs a Type column. */
  showTypeColumn?: boolean;
  onK8sCellFilter?: (args: {
    readonly entity: Entity;
    readonly target: K8sCellFilterTarget;
  }) => void;
}) => {
  const [isOpen, setIsOpen] = useState(true);
  const accordionId = useGeneratedHtmlId({
    prefix: 'securityGrouping',
    suffix: String(index),
  });

  const isK8s = bucket.category === 'kubernetes';
  const isCloud = bucket.category === 'cloud';
  const hasChildren = bucket.children.length > 0;

  // Kubernetes filters — inline, same as the other views.
  const [clusterFilter, setClusterFilter] = useState<string>(KUBERNETES_FILTER_ALL);
  const [nodeFilter, setNodeFilter] = useState<string>(KUBERNETES_FILTER_ALL);
  const [namespaceFilter, setNamespaceFilter] = useState<string>(KUBERNETES_FILTER_ALL);
  const [deploymentFilter, setDeploymentFilter] = useState<string>(KUBERNETES_FILTER_ALL);

  const clusterNames = useMemo(
    () => (isK8s ? getKubernetesClusterNames(bucket.entities) : []),
    [isK8s, bucket.entities]
  );
  const nodeNames = useMemo(
    () => (isK8s ? getKubernetesNodeNames(bucket.entities, clusterFilter, clusterNames) : []),
    [isK8s, bucket.entities, clusterFilter, clusterNames]
  );
  const namespaceNames = useMemo(
    () => (isK8s ? getKubernetesNamespaceNames(bucket.entities, clusterFilter, clusterNames) : []),
    [isK8s, bucket.entities, clusterFilter, clusterNames]
  );
  const deploymentNames = useMemo(
    () =>
      isK8s
        ? getKubernetesDeploymentNames(
            bucket.entities,
            clusterFilter,
            namespaceFilter,
            clusterNames
          )
        : [],
    [isK8s, bucket.entities, clusterFilter, namespaceFilter, clusterNames]
  );

  const effectiveNodeFilter =
    nodeFilter !== KUBERNETES_FILTER_ALL && !nodeNames.includes(nodeFilter)
      ? KUBERNETES_FILTER_ALL
      : nodeFilter;
  const effectiveNamespaceFilter =
    namespaceFilter !== KUBERNETES_FILTER_ALL && !namespaceNames.includes(namespaceFilter)
      ? KUBERNETES_FILTER_ALL
      : namespaceFilter;
  const effectiveDeploymentFilter =
    deploymentFilter !== KUBERNETES_FILTER_ALL && !deploymentNames.includes(deploymentFilter)
      ? KUBERNETES_FILTER_ALL
      : deploymentFilter;

  const handleClusterChange = useCallback((next: string) => {
    setClusterFilter(next);
    setNodeFilter(KUBERNETES_FILTER_ALL);
    setNamespaceFilter(KUBERNETES_FILTER_ALL);
    setDeploymentFilter(KUBERNETES_FILTER_ALL);
  }, []);

  // Cloud provider filter — mirrors the K8s cluster filter.
  const [providerFilter, setProviderFilter] = useState<string>(CLOUD_PROVIDER_FILTER_ALL);

  const visibleEntities = useMemo(() => {
    let result = bucket.entities;
    if (isK8s) {
      result = filterKubernetesEntities(
        result,
        clusterFilter,
        effectiveNamespaceFilter,
        effectiveDeploymentFilter,
        effectiveNodeFilter,
        clusterNames
      ) as Entity[];
    }
    if (isCloud) {
      result = filterEntitiesByProvider(result, providerFilter) as Entity[];
    }
    return result;
  }, [
    isK8s,
    isCloud,
    bucket.entities,
    clusterFilter,
    effectiveNamespaceFilter,
    effectiveDeploymentFilter,
    effectiveNodeFilter,
    clusterNames,
    providerFilter,
  ]);
  const visibleAlertingCount = useMemo(
    () => visibleEntities.filter((e) => e.alerts && e.alerts.active > 0).length,
    [visibleEntities]
  );

  // When a filter is active, rebuild child buckets from filtered entities.
  const needsChildRebuild =
    (isK8s &&
      (clusterFilter !== KUBERNETES_FILTER_ALL ||
        effectiveNodeFilter !== KUBERNETES_FILTER_ALL ||
        effectiveNamespaceFilter !== KUBERNETES_FILTER_ALL ||
        effectiveDeploymentFilter !== KUBERNETES_FILTER_ALL)) ||
    (isCloud && providerFilter !== CLOUD_PROVIDER_FILTER_ALL);
  const visibleChildren = useMemo(() => {
    if (!hasChildren) return [];
    if (!needsChildRebuild) return bucket.children;
    const childMap = new Map<string, Entity[]>();
    for (const entity of visibleEntities) {
      const key = entity.subType ?? entity.type;
      const list = childMap.get(key) ?? [];
      list.push(entity);
      childMap.set(key, list);
    }
    const rebuilt = [...childMap.entries()]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(([label, ents]) => ({
        label: isK8s ? kubernetesSubTypeDisplayLabel(label) : label,
        entities: ents,
        alertingCount: ents.filter((e) => e.alerts && e.alerts.active > 0).length,
        category: ents[0]?.category ?? ('kubernetes' as EntityCategoryId),
        children: [] as GroupBucket[],
      }));
    // Apply canonical K8s ordering when applicable.
    return isK8s ? sortByK8sOrder(rebuilt) : rebuilt;
  }, [hasChildren, needsChildRebuild, isK8s, bucket.children, visibleEntities]);

  return (
    <EuiAccordion
      id={accordionId}
      initialIsOpen
      onToggle={setIsOpen}
      className="groupingAccordionForm"
      buttonContent={<GroupLabel label={bucket.label} heading="h4" titleSize="xs" />}
      extraAction={
        <AccordionBadges
          entityCount={visibleEntities.length}
          alertingCount={visibleAlertingCount}
          gauge={
            !isOpen && visibleChildren.length === 0 ? (
              <InventoryCollapsedColorGauge
                entities={visibleEntities}
                refreshTick={refreshTick}
                paletteEnabled
              />
            ) : null
          }
        />
      }
      paddingSize="s"
      data-test-subj={`securityGrouping-accordion-${index}`}
    >
      {visibleChildren.length > 0 ? (
        <>
          {visibleChildren.map((child, childIndex) => (
            <React.Fragment key={child.label}>
              {childIndex > 0 ? <EuiSpacer size="s" /> : null}
              <ChildAccordion
                bucket={child}
                parentIndex={index}
                childIndex={childIndex}
                onSelectEntity={onSelectEntity}
                onSelectEntityAlerts={onSelectEntityAlerts}
                refreshTick={refreshTick}
                density={density}
                onK8sCellFilter={onK8sCellFilter}
              />
            </React.Fragment>
          ))}
        </>
      ) : (
        <EntityDataGridSection
          category={bucket.category}
          nested
          borderless
          rows={visibleEntities}
          onSelectEntity={onSelectEntity}
          onSelectEntityAlerts={onSelectEntityAlerts}
          refreshTick={refreshTick}
          density={density}
          showTypeColumn={showTypeColumn}
          onK8sCellFilter={onK8sCellFilter}
        />
      )}
    </EuiAccordion>
  );
};

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

interface Props {
  readonly entities: readonly Entity[];
  readonly onSelectEntity: (entityName: string) => void;
  /** When set, Alerts badges open the flyout on the Alerts tab. */
  readonly onSelectEntityAlerts?: (entityName: string) => void;
  readonly groupByFields: readonly GroupByFieldDef[];
  readonly activeGroupBy: readonly string[];
  readonly refreshTick?: number;
  /** Page-level density from Display options (shared by every table). */
  readonly density?: ListDensity;
  readonly onK8sCellFilter?: (args: {
    readonly entity: Entity;
    readonly target: K8sCellFilterTarget;
  }) => void;
}

export const SecurityGroupingView = ({
  entities,
  onSelectEntity,
  onSelectEntityAlerts,
  groupByFields,
  activeGroupBy,
  refreshTick,
  density = DEFAULT_LIST_DENSITY,
  onK8sCellFilter,
}: Props) => {
  const { euiTheme } = useEuiTheme();
  const isUngrouped = activeGroupBy.length === 0;
  const showTypeColumn = activeGroupBy.length === 1 && activeGroupBy[0] === 'category';

  const resolvedFields = useMemo(
    () =>
      isUngrouped
        ? []
        : activeGroupBy
            .map((id) => groupByFields.find((f) => f.id === id))
            .filter((f): f is GroupByFieldDef => f != null),
    [groupByFields, activeGroupBy, isUngrouped]
  );

  const buckets = useMemo(
    () => (resolvedFields.length > 0 ? buildBuckets(entities, resolvedFields) : []),
    [entities, resolvedFields]
  );

  const handleSelectEntity = useCallback((name: string) => onSelectEntity(name), [onSelectEntity]);

  if (entities.length === 0) {
    return (
      <EuiEmptyPrompt
        iconType="filter"
        data-test-subj="entityCentricLabSecurityGroupingEmpty"
        title={
          <h2>
            {i18n.translate(
              'xpack.streams.entityCentricLab.entities.securityGrouping.empty.title',
              {
                defaultMessage: 'No {things} match your filters',
                values: { things: labThings(true) },
              }
            )}
          </h2>
        }
        body={
          <EuiText size="s" color="subdued">
            <p>
              {i18n.translate(
                'xpack.streams.entityCentricLab.entities.securityGrouping.empty.body',
                {
                  defaultMessage: 'Try removing one or more filters to see {things}.',
                  values: { things: labThings(true) },
                }
              )}
            </p>
          </EuiText>
        }
      />
    );
  }

  // Flat table when no grouping is selected — no section header.
  if (isUngrouped) {
    const category: EntityCategoryId = entities.length > 0 ? entities[0].category : 'kubernetes';
    return (
      <EntityDataGridSection
        category={category}
        nested
        borderless
        rows={entities}
        onSelectEntity={handleSelectEntity}
        onSelectEntityAlerts={onSelectEntityAlerts}
        refreshTick={refreshTick}
        density={density}
        onK8sCellFilter={onK8sCellFilter}
      />
    );
  }

  return (
    <div css={containerCss(euiTheme.border.thin)}>
      {buckets.map((bucket, index) => (
        <React.Fragment key={bucket.label}>
          <GroupAccordion
            bucket={bucket}
            index={index}
            onSelectEntity={handleSelectEntity}
            onSelectEntityAlerts={onSelectEntityAlerts}
            refreshTick={refreshTick}
            density={density}
            showTypeColumn={showTypeColumn}
            onK8sCellFilter={onK8sCellFilter}
          />
          {index < buckets.length - 1 ? <EuiSpacer size="xs" /> : null}
        </React.Fragment>
      ))}
    </div>
  );
};

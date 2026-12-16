/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Dashboards list tab — shows managed and custom dashboards as a link list
 * instead of embedding them inline. Users can add custom dashboards from a
 * searchable multi-select picker; selections persist in localStorage.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiCheckbox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiIconTip,
  EuiLink,
  EuiPanel,
  EuiHorizontalRule,
  EuiPopover,
  EuiSelectable,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import type { EuiSelectableOption } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';
import { getOotbDashboards } from './dashboards_tab';
import type { DashboardDescriptor } from './dashboards_tab';
import { entityTypeToKind, inferEntityKind } from './kind_templates';
import { useEntityFlyoutServices } from './services_context';
import { useFlyoutTableFont } from './flyout_table_font';
import { useEntityDisplayName } from './entity_display_name';
import { ENTITY_CENTRIC_LAB_SESSION_TAG } from './build_entity_flyout_attachment';
// Thumbnail assets kept for when the variation toggle re-enables them.
// @ts-expect-error image import
import clusterDetailThumb from './assets/dashboard_thumbnails/cluster_detail.jpg';
// @ts-expect-error image import
import nodeDetailThumb from './assets/dashboard_thumbnails/node_detail.jpg';
// @ts-expect-error image import
import namespaceDetailThumb from './assets/dashboard_thumbnails/namespace_detail.jpg';
// @ts-expect-error image import
import deploymentDetailThumb from './assets/dashboard_thumbnails/deployment_detail.jpg';
// @ts-expect-error image import
import podDetailThumb from './assets/dashboard_thumbnails/pod_detail.jpg';

// ---------------------------------------------------------------------------
// Fake available dashboards for the custom picker
// ---------------------------------------------------------------------------

const AVAILABLE_CUSTOM_DASHBOARDS: readonly { id: string; title: string; description: string }[] = [
  {
    id: 'custom-resource-usage',
    title: 'Entity usage overview',
    description: 'CPU, memory, disk utilization breakdown by entity',
  },
  {
    id: 'custom-network-traffic',
    title: 'Network Traffic Analysis',
    description: 'Inbound/outbound traffic, packet loss, latency',
  },
  {
    id: 'custom-error-tracking',
    title: 'Error Tracking Dashboard',
    description: 'Error rates, top errors, error trends over time',
  },
  {
    id: 'custom-cost-allocation',
    title: 'Cost Allocation',
    description: 'Infrastructure cost breakdown by team and service',
  },
  {
    id: 'custom-sla-compliance',
    title: 'SLA Compliance Report',
    description: 'SLA targets, breach trends, compliance percentages',
  },
  {
    id: 'custom-capacity-planning',
    title: 'Capacity Planning',
    description: 'Growth projections, utilization forecasts, headroom',
  },
  {
    id: 'custom-security-overview',
    title: 'Security Overview',
    description: 'Failed logins, vulnerability scan results, anomalies',
  },
  {
    id: 'custom-deployment-tracker',
    title: 'Deployment Tracker',
    description: 'Recent deployments, rollback history, change frequency',
  },
  {
    id: 'custom-log-analysis',
    title: 'Log Analysis Dashboard',
    description: 'Log volume, severity distribution, top patterns',
  },
  {
    id: 'custom-user-experience',
    title: 'User Experience Metrics',
    description: 'Page load times, Core Web Vitals, user satisfaction',
  },
];

// ---------------------------------------------------------------------------
// localStorage helpers
// ---------------------------------------------------------------------------

interface StoredCustomDashboard {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** When true the dashboard is shown for every entity of the same kind. */
  readonly enabled: boolean;
  /** When `enabled` is false, the dashboard is only shown for this specific entity. */
  readonly scopedToEntity?: string;
  /** When true, scope the dashboard to this resource (filter pill) using its name. */
  readonly portResourceName?: boolean;
}

const storageKey = (kind: string): string => `elasticOn_customDashboards_${kind}`;

const loadCustomDashboards = (kind: string): StoredCustomDashboard[] => {
  try {
    const raw = localStorage.getItem(storageKey(kind));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Array<
      Omit<StoredCustomDashboard, 'enabled'> & { enabled?: boolean }
    >;
    return parsed.map((d) => ({
      ...d,
      enabled: d.enabled ?? true,
      portResourceName: d.portResourceName ?? false,
    }));
  } catch {
    return [];
  }
};

const saveCustomDashboards = (kind: string, dashboards: StoredCustomDashboard[]): void => {
  localStorage.setItem(storageKey(kind), JSON.stringify(dashboards));
};

// ---------------------------------------------------------------------------
// Dashboard thumbnail mapping
// ---------------------------------------------------------------------------

const DASHBOARD_THUMBNAILS: Record<string, string> = {
  cluster: clusterDetailThumb,
  node: nodeDetailThumb,
  namespace: namespaceDetailThumb,
  deployment: deploymentDetailThumb,
  pod: podDetailThumb,
};

const getThumbnailForDashboard = (dashboard: {
  title: string;
  id?: string;
}): string | undefined => {
  const t = dashboard.title.toLowerCase();
  if (t.includes('cluster')) return DASHBOARD_THUMBNAILS.cluster;
  if (t.includes('node')) return DASHBOARD_THUMBNAILS.node;
  if (t.includes('pod')) return DASHBOARD_THUMBNAILS.pod;
  if (t.includes('namespace')) return DASHBOARD_THUMBNAILS.namespace;
  if (t.includes('deployment')) return DASHBOARD_THUMBNAILS.deployment;
  return undefined;
};

// ---------------------------------------------------------------------------
// Thumbnail cell with hover-to-enlarge popover
// ---------------------------------------------------------------------------

const thumbnailSmallCss = css`
  width: 64px;
  height: 40px;
  object-fit: cover;
  object-position: top left;
  border-radius: 3px;
  cursor: pointer;
`;

const thumbnailLargeCss = css`
  width: 480px;
  max-height: 320px;
  object-fit: contain;
  border-radius: 4px;
`;

const placeholderCss = css`
  width: 64px;
  height: 40px;
  border-radius: 3px;
  display: flex;
  align-items: center;
  justify-content: center;
`;

const ThumbnailCell: React.FC<{ title: string; id?: string }> = ({ title, id }) => {
  const [isOpen, setIsOpen] = useState(false);
  const { euiTheme } = useEuiTheme();
  const src = getThumbnailForDashboard({ title, id });

  if (!src) {
    return (
      <div css={placeholderCss} style={{ background: euiTheme.colors.lightShade }}>
        <EuiText size="xs" color="subdued">
          —
        </EuiText>
      </div>
    );
  }

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      button={
        <img
          src={src}
          alt={title}
          css={thumbnailSmallCss}
          onMouseEnter={() => setIsOpen(true)}
          onMouseLeave={() => setIsOpen(false)}
        />
      }
      panelPaddingSize="s"
      anchorPosition="rightCenter"
      onMouseEnter={() => setIsOpen(true)}
      onMouseLeave={() => setIsOpen(false)}
    >
      <EuiPanel paddingSize="none" hasShadow={false}>
        <img src={src} alt={title} css={thumbnailLargeCss} />
      </EuiPanel>
    </EuiPopover>
  );
};

// ---------------------------------------------------------------------------
// Managed dashboards description mapping
// ---------------------------------------------------------------------------

const dashboardDescription = (d: DashboardDescriptor): string => {
  const t = d.title;
  if (t.includes('Node')) return 'Node-level metrics and health status';
  if (t.includes('Pod')) return 'Pod lifecycle, restarts, and capacity consumption';
  if (t.includes('Cluster')) return 'Cluster-wide capacity and workload distribution';
  if (t.includes('Namespace')) return 'Namespace quotas and pod health';
  if (t.includes('Deployment'))
    return 'Deployment rollout status, replica counts, and availability';
  if (t.includes('Workload')) return 'Workload health, replica sets, and rollout status';
  if (t.includes('Host') || t.includes('host'))
    return 'Host CPU, memory, disk, and network metrics';
  if (t.includes('Service') || t.includes('APM'))
    return 'Service latency, throughput, and error rates';
  return 'Dashboard metrics and visualizations';
};

// ---------------------------------------------------------------------------
// Dashboard deep-link URL builder
// ---------------------------------------------------------------------------

/**
 * Derive the Kibana base path from the current URL.
 * E.g. `http://host:5601/nid/s/nicolas-prouvost/app/streams/...`
 *  → `/nid/s/nicolas-prouvost`
 */
const getBasePath = (): string => {
  const idx = window.location.pathname.indexOf('/app/');
  return idx > 0 ? window.location.pathname.slice(0, idx) : '';
};

/**
 * Build a Kibana dashboard deep-link URL for a managed dashboard, scoped
 * to a specific entity. The entity filter is placed in `_a` (app state)
 * so it merges with the dashboard's built-in search-source filters.
 * Time range goes in `_g` (global state).
 */
export const buildDashboardHref = (dashboard: DashboardDescriptor, entityName: string): string => {
  const id = dashboard.savedObjectId ?? dashboard.id;
  const basePath = getBasePath();

  const globalState = `_g=(refreshInterval:(pause:!t,value:60000),time:(from:now-24h,to:now))`;

  const appState =
    dashboard.scopeField && entityName
      ? `&_a=(filters:!((query:(match_phrase:(${dashboard.scopeField}:'${entityName}')))))`
      : '';

  return `${basePath}/app/dashboards#/view/${id}?${globalState}${appState}`;
};

const resolveScopeFieldForEntity = (entityName: string, entityType?: string): string => {
  const managed = getOotbDashboards(entityName, entityType);
  const scopeField = managed[0]?.scopeField;
  return scopeField && scopeField.length > 0 ? scopeField : 'host.name';
};

const buildCustomDashboardHref = (
  item: StoredCustomDashboard,
  entityName: string,
  entityType?: string
): string => {
  const id = item.id;
  const basePath = getBasePath();
  const globalState = `_g=(refreshInterval:(pause:!t,value:60000),time:(from:now-24h,to:now))`;
  if (!item.portResourceName) {
    return `${basePath}/app/dashboards#/view/${id}?${globalState}`;
  }
  const scopeField = resolveScopeFieldForEntity(entityName, entityType);
  const appState = `&_a=(filters:!((query:(match_phrase:(${scopeField}:'${entityName}')))))`;
  return `${basePath}/app/dashboards#/view/${id}?${globalState}${appState}`;
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export interface DashboardPreviewRequest {
  readonly title: string;
  readonly href: string;
  readonly dashboard: DashboardDescriptor;
}

export interface DashboardsListTabProps {
  readonly entityName: string;
  readonly entityType?: string;
  /** When provided, clicking a dashboard name calls this instead of opening a new tab. */
  readonly onPreviewDashboard?: (request: DashboardPreviewRequest) => void;
  /**
   * When true, shows the hover-to-enlarge thumbnail column. Controlled by
   * the lab's "Dashboard thumbnails" variation; defaults to hidden.
   */
  readonly showThumbnails?: boolean;
}

export const DashboardsListTab: React.FC<DashboardsListTabProps> = ({
  entityName,
  entityType,
  onPreviewDashboard,
  showThumbnails = false,
}) => {
  const { euiTheme } = useEuiTheme();
  const { agentBuilder } = useEntityFlyoutServices();
  const { textSize, tableCss } = useFlyoutTableFont();
  const displayName = useEntityDisplayName(entityName, entityType);
  const kind = entityTypeToKind(entityType) ?? inferEntityKind(entityName) ?? 'host';

  const handleCreateDashboard = useCallback(() => {
    if (!agentBuilder?.openChat) return;
    const initialMessage = entityType
      ? i18n.translate(
          'entityCentricLabFlyout.dashboardsList.custom.createDashboardInitialMessageWithType',
          {
            defaultMessage:
              'Create a dashboard for "{resourceName}" ({resourceType}). Design it for this entity type—not just this instance—so it works for any similar entity opened from Infrastructure. Include panels that support drill-down so linking with "Port entity name to dashboard" scopes the view to the current entity.',
            values: { resourceName: entityName, resourceType: entityType },
          }
        )
      : i18n.translate(
          'entityCentricLabFlyout.dashboardsList.custom.createDashboardInitialMessage',
          {
            defaultMessage:
              'Create a dashboard for "{resourceName}". Design it for this entity type—not just this instance—so it works for any similar entity opened from Infrastructure. Include panels that support drill-down so linking with "Port entity name to dashboard" scopes the view to the current entity.',
            values: { resourceName: entityName },
          }
        );
    agentBuilder.openChat({
      newConversation: true,
      sessionTag: ENTITY_CENTRIC_LAB_SESSION_TAG,
      initialMessage,
      autoSendInitialMessage: false,
    });
  }, [agentBuilder, entityName, entityType]);

  // --- Managed dashboards ---
  const managedDashboards = useMemo(
    () => getOotbDashboards(entityName, entityType),
    [entityName, entityType]
  );

  // --- Custom dashboards (localStorage) ---
  const [allCustomDashboards, setAllCustomDashboards] = useState<StoredCustomDashboard[]>(() =>
    loadCustomDashboards(kind)
  );

  // Show dashboards that are either enabled for all entities of this kind,
  // or scoped specifically to the current entity.
  const customDashboards = useMemo(
    () => allCustomDashboards.filter((d) => d.enabled || d.scopedToEntity === entityName),
    [allCustomDashboards, entityName]
  );

  const handleRemoveCustom = useCallback(
    (id: string) => {
      const updated = allCustomDashboards.filter((d) => d.id !== id);
      setAllCustomDashboards(updated);
      saveCustomDashboards(kind, updated);
    },
    [allCustomDashboards, kind]
  );

  const handleAddCustom = useCallback(
    (toAdd: StoredCustomDashboard[]) => {
      const existingIds = new Set(allCustomDashboards.map((d) => d.id));
      const newOnes = toAdd.filter((d) => !existingIds.has(d.id));
      if (newOnes.length === 0) return;
      const updated = [...allCustomDashboards, ...newOnes];
      setAllCustomDashboards(updated);
      saveCustomDashboards(kind, updated);
    },
    [allCustomDashboards, kind]
  );

  // --- Managed table columns ---
  const managedColumns = useMemo<Array<EuiBasicTableColumn<DashboardDescriptor>>>(
    () => [
      ...(showThumbnails
        ? [
            {
              field: 'id',
              name: '',
              width: '80px',
              render: (_: string, item: DashboardDescriptor) => (
                <ThumbnailCell title={item.title} id={item.id} />
              ),
            } satisfies EuiBasicTableColumn<DashboardDescriptor>,
          ]
        : []),
      {
        field: 'title',
        name: i18n.translate('entityCentricLabFlyout.dashboardsList.managed.name', {
          defaultMessage: 'Name',
        }),
        width: '40%',
        render: (title: string, item: DashboardDescriptor) => {
          const href = buildDashboardHref(item, entityName);
          if (onPreviewDashboard) {
            return (
              <EuiLink onClick={() => onPreviewDashboard({ title, href, dashboard: item })}>
                {title}
              </EuiLink>
            );
          }
          return (
            <EuiLink
              href={href}
              onClick={(e: React.MouseEvent) => {
                e.preventDefault();
                window.open(href, '_blank', 'noopener');
              }}
              external
            >
              {title}
            </EuiLink>
          );
        },
      },
      {
        field: 'title',
        name: i18n.translate('entityCentricLabFlyout.dashboardsList.managed.description', {
          defaultMessage: 'Description',
        }),
        render: (_: string, item: DashboardDescriptor) => (
          <EuiText size={textSize} color="subdued">
            {dashboardDescription(item)}
          </EuiText>
        ),
      },
    ],
    [entityName, onPreviewDashboard, showThumbnails, textSize]
  );

  // --- Custom table columns ---
  const customColumns = useMemo<Array<EuiBasicTableColumn<StoredCustomDashboard>>>(
    () => [
      ...(showThumbnails
        ? [
            {
              field: 'id',
              name: '',
              width: '80px',
              render: (_: string, item: StoredCustomDashboard) => (
                <ThumbnailCell title={item.title} id={item.id} />
              ),
            } satisfies EuiBasicTableColumn<StoredCustomDashboard>,
          ]
        : []),
      {
        field: 'title',
        name: i18n.translate('entityCentricLabFlyout.dashboardsList.custom.name', {
          defaultMessage: 'Name',
        }),
        width: '40%',
        render: (title: string, item: StoredCustomDashboard) => {
          const href = buildCustomDashboardHref(item, entityName, entityType);
          const scopeField = item.portResourceName
            ? resolveScopeFieldForEntity(entityName, entityType)
            : '';
          return (
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
              <EuiFlexItem grow={false}>
                {onPreviewDashboard ? (
                  <EuiLink
                    onClick={() =>
                      onPreviewDashboard({
                        title,
                        href,
                        dashboard: {
                          id: item.id,
                          title,
                          savedObjectTitle: title,
                          savedObjectId: item.id,
                          scopeField,
                        },
                      })
                    }
                  >
                    {title}
                  </EuiLink>
                ) : (
                  <EuiLink
                    href={href}
                    onClick={(e: React.MouseEvent) => {
                      e.preventDefault();
                      window.open(href, '_blank', 'noopener');
                    }}
                    external
                  >
                    {title}
                  </EuiLink>
                )}
              </EuiFlexItem>
              {item.portResourceName ? (
                <EuiFlexItem grow={false}>
                  <EuiBadge color="hollow">{displayName}</EuiBadge>
                </EuiFlexItem>
              ) : null}
              {!item.enabled && item.scopedToEntity ? (
                <EuiFlexItem grow={false}>
                  <EuiBadge color="hollow">{item.scopedToEntity} only</EuiBadge>
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
          );
        },
      },
      {
        field: 'description',
        name: i18n.translate('entityCentricLabFlyout.dashboardsList.custom.description', {
          defaultMessage: 'Description',
        }),
        render: (description: string) => (
          <EuiText size={textSize} color="subdued">
            {description}
          </EuiText>
        ),
      },
      {
        field: 'id',
        name: '',
        width: '40px',
        render: (_: string, item: StoredCustomDashboard) => (
          <RemoveDashboardButton dashboard={item} onConfirm={() => handleRemoveCustom(item.id)} />
        ),
      },
    ],
    [
      displayName,
      entityName,
      entityType,
      handleRemoveCustom,
      onPreviewDashboard,
      showThumbnails,
      textSize,
    ]
  );

  return (
    <div data-test-subj="entityCentricLabDashboardsListTab">
      {/* --- Managed dashboards --- */}
      <EuiTitle size="xxs">
        <h4>
          {i18n.translate('entityCentricLabFlyout.dashboardsList.managed.title', {
            defaultMessage: 'Managed dashboards',
          })}
        </h4>
      </EuiTitle>
      <EuiSpacer size="s" />
      {managedDashboards.length > 0 ? (
        <div css={tableCss}>
          <EuiBasicTable
            items={managedDashboards as DashboardDescriptor[]}
            columns={managedColumns}
            tableLayout="auto"
            css={css`
              .euiTableCellContent {
                padding-block: ${euiTheme.size.xs};
              }
            `}
          />
        </div>
      ) : (
        <EuiText size="s" color="subdued">
          <p>
            {i18n.translate('entityCentricLabFlyout.dashboardsList.managed.empty', {
              defaultMessage: 'No managed dashboards available for this entity type.',
            })}
          </p>
        </EuiText>
      )}

      <EuiSpacer size="l" />

      {/* --- Custom dashboards --- */}
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xxs">
            <h4>
              {i18n.translate('entityCentricLabFlyout.dashboardsList.custom.title', {
                defaultMessage: 'Custom dashboards',
              })}
            </h4>
          </EuiTitle>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiText size="xs" color="subdued">
        <p>
          {i18n.translate('entityCentricLabFlyout.dashboardsList.custom.subtitle', {
            defaultMessage: 'Add your own custom dashboards.',
          })}
        </p>
      </EuiText>
      <EuiSpacer size="s" />

      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <AddDashboardPicker
            existingIds={new Set(customDashboards.map((d) => d.id))}
            onAdd={handleAddCustom}
            entityName={entityName}
            entityType={entityType}
          />
        </EuiFlexItem>
        {agentBuilder?.openChat ? (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              color="primary"
              onClick={handleCreateDashboard}
              data-test-subj="entityCentricLabDashboardsListCreateDashboard"
            >
              {i18n.translate(
                'entityCentricLabFlyout.dashboardsList.custom.createDashboardButtonLabel',
                { defaultMessage: 'Create dashboard' }
              )}
              <EuiIcon
                type="sparkles"
                size="m"
                color={euiTheme.colors.textAssistance}
                aria-hidden={true}
                css={css`
                  margin-inline-start: ${euiTheme.size.xs};
                `}
              />
            </EuiButtonEmpty>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>

      {customDashboards.length > 0 ? (
        <>
          <EuiSpacer size="s" />
          <div css={tableCss}>
            <EuiBasicTable
              items={customDashboards as StoredCustomDashboard[]}
              columns={customColumns}
              tableLayout="auto"
              css={css`
                .euiTableCellContent {
                  padding-block: ${euiTheme.size.xs};
                }
              `}
            />
          </div>
        </>
      ) : null}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Dashboard picker popover
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Remove button with confirmation for type-wide dashboards
// ---------------------------------------------------------------------------

const RemoveDashboardButton: React.FC<{
  dashboard: StoredCustomDashboard;
  onConfirm: () => void;
}> = ({ dashboard, onConfirm }) => {
  const [isOpen, setIsOpen] = useState(false);

  if (!dashboard.enabled) {
    return (
      <EuiButtonIcon
        iconType="trash"
        color="danger"
        aria-label={i18n.translate('entityCentricLabFlyout.dashboardsList.custom.remove', {
          defaultMessage: 'Remove dashboard',
        })}
        onClick={onConfirm}
      />
    );
  }

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      button={
        <EuiButtonIcon
          iconType="trash"
          color="danger"
          aria-label={i18n.translate('entityCentricLabFlyout.dashboardsList.custom.remove', {
            defaultMessage: 'Remove dashboard',
          })}
          onClick={() => setIsOpen(true)}
        />
      }
      panelPaddingSize="m"
      anchorPosition="leftCenter"
    >
      <div style={{ maxWidth: 280 }}>
        <EuiText size="s">
          <p>
            <strong>
              {i18n.translate('entityCentricLabFlyout.dashboardsList.custom.removeConfirmTitle', {
                defaultMessage: 'Remove for all entities of this type?',
              })}
            </strong>
          </p>
          <p>
            {i18n.translate('entityCentricLabFlyout.dashboardsList.custom.removeConfirmBody', {
              defaultMessage:
                'This dashboard is shared across every entity of the same type. Removing it removes it from all of them.',
            })}
          </p>
        </EuiText>
        <EuiSpacer size="s" />
        <EuiFlexGroup gutterSize="s" justifyContent="flexEnd" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="s" onClick={() => setIsOpen(false)}>
              {i18n.translate('entityCentricLabFlyout.dashboardsList.custom.removeCancel', {
                defaultMessage: 'Cancel',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              color="danger"
              onClick={() => {
                onConfirm();
                setIsOpen(false);
              }}
            >
              {i18n.translate('entityCentricLabFlyout.dashboardsList.custom.removeConfirm', {
                defaultMessage: 'Remove',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
      </div>
    </EuiPopover>
  );
};

// ---------------------------------------------------------------------------
// Dashboard picker popover
// ---------------------------------------------------------------------------

const AddDashboardPicker: React.FC<{
  existingIds: Set<string>;
  onAdd: (dashboards: StoredCustomDashboard[]) => void;
  entityName: string;
  entityType?: string;
}> = ({ existingIds, onAdd, entityName, entityType }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [showForSimilar, setShowForSimilar] = useState(true);
  const [portResourceName, setPortResourceName] = useState(false);

  const [options, setOptions] = useState<EuiSelectableOption[]>(() =>
    AVAILABLE_CUSTOM_DASHBOARDS.filter((d) => !existingIds.has(d.id)).map((d) => ({
      label: d.title,
      key: d.id,
      checked: undefined,
    }))
  );

  // Refresh options when popover opens (in case existingIds changed)
  const handleOpen = useCallback(() => {
    setOptions(
      AVAILABLE_CUSTOM_DASHBOARDS.filter((d) => !existingIds.has(d.id)).map((d) => ({
        label: d.title,
        key: d.id,
        checked: undefined,
      }))
    );
    setShowForSimilar(true);
    setPortResourceName(false);
    setIsOpen(true);
  }, [existingIds]);

  const handleConfirm = useCallback(() => {
    const selected = options
      .filter((o) => o.checked === 'on')
      .map((o) => {
        const source = AVAILABLE_CUSTOM_DASHBOARDS.find((d) => d.id === o.key)!;
        return {
          id: source.id,
          title: source.title,
          description: source.description,
          enabled: showForSimilar,
          portResourceName,
          ...(!showForSimilar ? { scopedToEntity: entityName } : {}),
        };
      });
    if (selected.length > 0) {
      onAdd(selected);
    }
    setIsOpen(false);
  }, [options, onAdd, portResourceName, showForSimilar, entityName]);

  const selectedCount = options.filter((o) => o.checked === 'on').length;

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      button={
        <EuiButtonEmpty iconType="plus" size="s" onClick={handleOpen}>
          {i18n.translate('entityCentricLabFlyout.dashboardsList.custom.addButton', {
            defaultMessage: 'Add dashboard',
          })}
        </EuiButtonEmpty>
      }
      panelPaddingSize="s"
      anchorPosition="downLeft"
    >
      <div style={{ width: 320 }}>
        <EuiSelectable
          options={options}
          onChange={setOptions}
          searchable
          searchProps={{
            placeholder: i18n.translate(
              'entityCentricLabFlyout.dashboardsList.custom.searchPlaceholder',
              { defaultMessage: 'Search dashboards…' }
            ),
            compressed: true,
          }}
          height={240}
        >
          {(list, search) => (
            <>
              {search}
              <EuiSpacer size="xs" />
              {list}
            </>
          )}
        </EuiSelectable>
        <EuiSpacer size="s" />
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiCheckbox
              id="show-for-similar-entities"
              label={i18n.translate('entityCentricLabFlyout.dashboardsList.custom.showForSimilar', {
                defaultMessage: 'Also show on other entities of this type',
              })}
              checked={showForSimilar}
              onChange={(e) => setShowForSimilar(e.target.checked)}
              compressed
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiIconTip
              type="info"
              color="subdued"
              position="top"
              content={i18n.translate(
                'entityCentricLabFlyout.dashboardsList.custom.showForSimilarHelp',
                {
                  defaultMessage:
                    'When on, the dashboard appears for every entity of the same type (for example, all pods). Turn off to keep it only on this entity ({resourceType} {resourceName}).',
                  values: {
                    resourceType: entityType ?? 'entity',
                    resourceName: entityName,
                  },
                }
              )}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiHorizontalRule margin="s" />
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiCheckbox
              id="port-resource-name-to-dashboard"
              label={i18n.translate(
                'entityCentricLabFlyout.dashboardsList.custom.portResourceName',
                { defaultMessage: 'Port entity name to dashboard' }
              )}
              checked={portResourceName}
              onChange={(e) => setPortResourceName(e.target.checked)}
              compressed
              data-test-subj="entityCentricLabDashboardsPortResourceName"
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiIconTip
              type="info"
              color="subdued"
              position="top"
              content={i18n.translate(
                'entityCentricLabFlyout.dashboardsList.custom.portResourceNameHelp',
                {
                  defaultMessage:
                    'When on, opening this dashboard applies a filter for "{resourceName}" so the dashboard opens scoped to this entity.',
                  values: { resourceName: entityName },
                }
              )}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        <EuiButtonEmpty
          size="s"
          onClick={handleConfirm}
          disabled={selectedCount === 0}
          iconType="check"
        >
          {i18n.translate('entityCentricLabFlyout.dashboardsList.custom.confirmButton', {
            defaultMessage: 'Add {count, plural, one {# dashboard} other {# dashboards}}',
            values: { count: selectedCount },
          })}
        </EuiButtonEmpty>
      </div>
    </EuiPopover>
  );
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Floating bottom-right popover that lets you switch between prototype
 * variations (data profiles, UI alternatives, …). ElasticOn-only.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EuiButton,
  EuiButtonGroup,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiHorizontalRule,
  EuiPopover,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';

import { useKibana } from '../../../hooks/use_kibana';
import { useVariationContext } from './variation_context';
import type { VariationDimension } from './variation_registry';

/**
 * Lab prototype build number shown in the variation selector.
 * Bump by 0.01 on each prototype push (e.g. 1.00 → 1.01 → 1.02).
 */
export const PROTOTYPE_VERSION = '1.51';

/**
 * Newest-first change log for the About tab. Update on each prototype push
 * alongside {@link PROTOTYPE_VERSION}. `details` is the commit body when one
 * exists (plain prose or short bullets).
 */
const PROTOTYPE_CHANGELOG: readonly {
  readonly date: string;
  readonly summary: string;
  readonly details?: string;
}[] = [
  {
    date: '2026-12-22',
    summary:
      'Anyone rollout stages run from a locked new experience through an MVP trial to a deprecated classic UI.',
    details:
      'Under Anyone, the stages are New, old is deprecated, MVP, GA-ready, and Deprecated. New, old is deprecated is the inventory with no modal and no way back from the three dots menu. MVP opens a trial modal for a Hosts and Kubernetes list that is fast, reliable, and schema agnostic, sorted by active alerts, with filters and a saved view. More improvements arrive once it is on. Dismiss says Remind me later, and the preview shows the Kubernetes list. GA-ready says a new version is ready and there is time to switch. On 30 September 2027 the classic experience is deprecated completely. That modal also calls out schema-agnostic scale and sorting by alerts. Deprecated shows only the benefits banner, including the list and hex map, and removes the New experience toggle. The Save and share views tour step points at the Save view button. Bump to v1.51.',
  },
  {
    date: '2026-12-21',
    summary: 'Anyone can switch the new experience, and a section reopens the view you left.',
    details:
      'Experience switch defaults to Anyone. Each person turns the new experience on or off from the three dots menu, with no Advanced Settings. Space (admin) stays in the variant selector. After the Anyone switch modal, the inventory shows the announcement banner with Take a tour. Turning the experience off, for Anyone or for a space, opens a modal on the classic page. Share feedback asks why they switched back, what they were trying to do, and anything else, then a toast says thanks. Leaving a section and coming back reopens the saved view that was open there. Bump to v1.50.',
  },
  {
    date: '2026-12-21',
    summary: 'The new experience switch is per space, and turning it off asks for confirmation.',
    details:
      'The switch modal title says the new infrastructure experience is for this space. The note says an admin can make the switch, everyone using the space will see it, and they can switch back from the three dots menu or from Advanced Settings. Turning the toggle off opens a confirmation that the classic experience returns for everyone in the space, and that it can be toggled back the same way. Bump to v1.49.',
  },
  {
    date: '2026-12-21',
    summary:
      'Phase 1 save is name only, identity columns are plain text, and the Traces tab is off.',
    details:
      'Saving or editing a view in Phase 1 asks only for the name. Description, set as default, and store time stay on Phase 3, and a Phase 1 update keeps the values already stored. View names must be unique, ignoring case. The header save note says the view appears in the header selector. Alerts and SLOs add a muted Create rule and Create SLO button. Cluster, namespace, and tag columns use plain text. Alerts stay badges, and Health stays a badge in Phase 3. The Traces tab stays hidden until Traces tab is On in the variant selector. Bump to v1.48.',
  },
  {
    date: '2026-12-17',
    summary: 'The view selector scrolls and can be searched, and manage shows descriptions.',
    details:
      'The header view list scrolls, and a search field filters by name or description. Manage saved views stays pinned under the list. A long name truncates on the button. In Manage, each description sits under the view name, and a light rule separates the rows. Bump to v1.47.',
  },
  {
    date: '2026-12-17',
    summary: 'Saved views live in the header by default, and a view can carry a description.',
    details:
      'The header selector lists saved views and Manage, and reads View plus the open view name. Save view is a split button: Save as opens the same dialog with Save as a new view selected, and Reset changes restores the saved setup. The page title is the section, then the view name. In the header variant the left nav highlights that section. A description can be set when saving, updating, or editing a view, and it shows under the name in the selector. Manage opens as a flyout: edit stays in the flyout, and delete confirms on the row. Bump to v1.46.',
  },
  {
    date: '2026-12-17',
    summary: 'A saved view stores the Alerts filter without copying it onto the section.',
    details:
      'Saving a view keeps the current Alerts filter, and opening the view restores it. Older views still open on All alerts. Going back to All entities from the left nav shows the filter that section had before the view, not the one saved on the view. Bump to v1.45.',
  },
  {
    date: '2026-12-17',
    summary:
      'Inventory groups by category then type, and a saved view leaves the section view mode alone.',
    details:
      'Group by starts as Entity category, then Entity type. A stored category-only choice from the previous default is updated once. Opening a saved view still shows its list or hex, and returning to the section from the left nav restores the mode set there. Bump to v1.44.',
  },
  {
    date: '2026-12-17',
    summary: 'The sorted table column shows an arrow next to its name.',
    details:
      'An up or down arrow sits beside the column title the table is sorted by, so the sort is easy to spot. The unsaved badge reads Unsaved changes in the view name. Bump to v1.43.',
  },
  {
    date: '2026-12-17',
    summary: 'A date range applies on its own, and the page fits again after the left nav reopens.',
    details:
      'The previous, zoom-out, and next buttons beside the date picker are gone. Changing the range updates the inventory without Refresh. Unsaved changes sits to the left of Save view in the header. Collapsing the left nav and opening it again no longer leaves the page wider than the screen. Saved view management stays available when the nav is collapsed, and the hex action copies the name. Bump to v1.42.',
  },
  {
    date: '2026-12-16',
    summary: 'Hex tooltips use the charts pattern, and only one Color by menu stays open.',
    details:
      'Hover shows the icon, type, name, and metric, with a sparkline when the metric has one, plus Right-click for more actions. Right-click opens See details, Filter for, Copy value, and the related links. A click still opens the flyout. Tab from a focused hex reaches those actions, and Escape closes the card. The previous full card remains as the Card variant. Opening a Color by menu closes any other one. Bump to v1.41.',
  },
  {
    date: '2026-12-15',
    summary: 'Flyout type follows the font-size variant, and the collapsed color bar is optional.',
    details:
      'Small keeps flyout tabs, tables, and entity detail values at 12px. Medium uses 14px. The active alert count sits in the bottom-right of its card. The collapsed color bar is a variation and starts off; the bell stays. Group by always includes Cloud provider. Open as a page uses the section icon, and the entity page alert count uses the same accent badge as the flyout. Bump to v1.40.',
  },
  {
    date: '2026-12-15',
    summary:
      'Collapsed groups show an alert bell and a color bar, and Accessibility uses severity colors.',
    details:
      'Collapsed hex groups and table sections keep the alert count where it is and add a bell when it is above zero. A color bar beside it follows the current Color by, and hovering a segment shows the label and count. Accessibility uses the severity yellow, orange, and red, with the muted green for healthy. The table style variation is gone, so the list always uses the accordion table. Bump to v1.39.',
  },
  {
    date: '2026-12-15',
    summary:
      'Inventory tables default to 12px, push flyouts are flat, and summary cards match the flyout.',
    details:
      'Font size is a variation. Small is the default and matches other Kibana tables. Medium is 14px. In Small, badges sit in the vertical center of the cell. Push flyouts have no drop shadow, only a hairline edge. Overlay keeps the shadow. Summary cards sit under search and filters and use the same metric tiles as the flyout golden signals. Bump to v1.38.',
  },
  {
    date: '2026-12-15',
    summary:
      'Color palette is a variation: Muted by default, or Accessibility with brightness steps.',
    details:
      'Color by: sits to the left of the picker. Color palette in the variant selector defaults to Muted, the pale green, yellow, and red. Accessibility keeps healthy tiles on that light green and uses the darker severity red for danger, with a darker gold for warning so the steps still separate in grayscale. Display options follows the same ramp. Bump to v1.37.',
  },
  {
    date: '2026-12-14',
    summary:
      'Inventory spacing and group outlines, and the flyout opens as a page from the header.',
    details:
      'Search, filters, and the Kubernetes dropdowns share an 8px gap, including the space after the search icon and before the time picker. Hex groups draw a light rule between nested blocks, and Color by sits on the same row as the group title. List groups keep a card outline; nested headers use a light rule instead of a box, and the table inside has no second border. The flyout header opens the entity as a page from an icon, without widening in place. Overview and Metrics sections are titles, not accordions. Bump to v1.36.',
  },
  {
    date: '2026-12-14',
    summary:
      'The time picker stays within 3 days, and the flyout can widen in place or open as a page.',
    details:
      'Inventory shortcuts stop at Last 3 days, and the Max 3 days label is gone from the header. The flyout header button enlarges or restores on click, and the icon switches with that state. A short hover opens Expand or Restore plus Open as a page. An enlarged flyout can still open a child, such as a log document. Bump to v1.35.',
  },
  {
    date: '2026-12-11',
    summary: 'Search and filters stay on screen while you scroll the inventory.',
    details:
      'The query bar and facet filters pin under the page header with an 8px gap, so they stay available on a long inventory. The count, view toggle, and group-by still scroll with the results. Bump to v1.34.',
  },
  {
    date: '2026-11-24',
    summary: 'Kubernetes overview renames Related resources to Related entities.',
    details:
      'The section at the bottom of the Kubernetes flyout Overview tab is now Related entities. Bump to v1.33.',
  },
  {
    date: '2026-11-24',
    summary:
      'Flyout header badges show category and type, and Environment and Region move into entity details.',
    details:
      'The first header badge is the category and the second is the type. A GCP Compute Engine host reads Hosts and GCP Compute Engine. Environment and Region are rows in entity details. The alerts badge opens the Alerts tab even when no alerts are set up. Bump to v1.32.',
  },
  {
    date: '2026-11-24',
    summary:
      'Mixed tables and hex groups use the shared metrics when every type in the category agrees.',
    details:
      'A list of one category opens with the same three sparkline columns as its types when those types share a metric set. Hosts, Functions, and Storage do. Kubernetes does not, so a mixed Kubernetes table stays on the identity columns. In the hex view, grouping that same category by Entity category offers those shared metrics in Color by. A mixed Kubernetes or Cloud group does not inherit metrics from one of its types. Bump to v1.31.',
  },
  {
    date: '2026-11-24',
    summary:
      'Flyout charts use the dashboard panel header, and hover only offers Copy to dashboard and Download CSV.',
    details:
      'Line charts in the entity flyout use the dashboard panel header, so the info icon sits on the title. Hovering a chart shows only the ellipsis. That menu has Copy to dashboard and Download CSV, with the same icons as a dashboard panel. Those actions are not repeated in the chart header. Bump to v1.30.',
  },
  {
    date: '2026-11-24',
    summary:
      'Hovering a flyout chart shows the dashboard action menu on the top edge, clear of the info icon.',
    details:
      'Charts in the entity flyout use the same hover menu as a dashboard panel, including Add to dashboard. The menu sits on the top border of the card so it no longer covers the info icon. Bump to v1.29.',
  },
  {
    date: '2026-11-23',
    summary:
      'Golden signal cards show a percent change, and Kubernetes nodes list their condition.',
    details:
      'Every overview card at the top of the flyout shows a signed percent above the value, labeled with the selected time window, such as +12% last 15 min. Kubernetes node details include Node condition: Ready, or one or more of Memory pressure, Disk pressure, and PID pressure. Bump to v1.28.',
  },
  {
    date: '2026-11-20',
    summary: 'Larger type icons in tables, and at most three sparkline columns by default.',
    details:
      'Type marks in the list sit one step larger next to the label. A table opens with at most three metric columns that draw a sparkline. Functions keeps Invocations, Error rate, and p99 duration. Storage keeps Request rate, 4xx error ratio, and First-byte latency. The other metrics stay in the column picker. Bump to v1.27.',
  },
  {
    date: '2026-11-20',
    summary: 'AWS service marks on the hex map, and a Type column with its icon in the list.',
    details:
      'Hex groups on the AWS page show the EC2, S3, and Lambda marks beside the group title. The list Type column shows a small mark next to the label when that type has one. Grouping by Entity category only keeps the Type column on every table, including Databases. Bump to v1.26.',
  },
  {
    date: '2026-11-20',
    summary:
      'Pod phase over time, a flyout time range that updates the content, and alert counts that match the inventory.',
    details:
      'Kubernetes pods show phase as colored rectangles over time in Golden signals. The series ends on the current phase, and the last rectangle stays fully visible. Pod details include the phase and reason, such as Failed (OOMKilled), on every pod. The flyout time picker shifts charts, logs, alerts, and embedded dashboards into the selected range. Hex tooltips use the entity type icon. Networking entities with no alert rules show No alerts set up in the flyout instead of a fake alert list; entities with zero firing alerts show 0. OpenAI and Anthropic use their own marks. Bump to v1.25.',
  },
  {
    date: '2026-11-20',
    summary:
      'Each inventory page keeps its own layout and filters. Kubernetes groups by category, then entity type.',
    details:
      'List or hex, group-by, search, and filters are stored for each left-nav page, so leaving Hosts and opening Kubernetes does not carry that page’s choices over. Other pages still open grouped by Entity category. Kubernetes opens grouped by Entity category, then Entity type. Filtering until nothing matches shows an empty state that asks you to remove filters. Flyout SLO counts use the same size as the process cards. Group headers say With active alerts. Density picker is a variation, off by default. Bump to v1.24.',
  },
  {
    date: '2026-11-19',
    summary: 'Summary cards are a variation, and inventory groups by category only.',
    details:
      'Summary cards is off by default. Turn it on to show the cards at the top of Inventory, above search and filters. Group by defaults to Entity category. Adding Entity type brings back the second level, including on the AWS page. A stored Category → Type selection from the previous default is treated as Category only. Bump to v1.23.',
  },
  {
    date: '2026-11-19',
    summary:
      'AWS Re-invent nav, type logos on inventory and flyouts, and Notifications & actions in the alerts table.',
    details:
      'AWS Re-invent (default Off) adds one AWS left-nav entry. That page locks group-by to Entity category (1) then Entity type (2), and lists EC2 instances, S3 buckets, and Lambda functions under AWS. AWS also appears in the entity categories filter. EC2, S3, and Lambda use architecture service marks; the AWS category keeps the AWS logo. List, hex, and flyout headers show a type logo when one exists (shared Kubernetes logo, product logos, and glyphs for OpenAI, Anthropic, Vault, Jenkins, and Custom worker). Flyout alerts rename the column to Notifications & actions: Enabled, or Disabled with a struck bell and a hover popover for snooze or maintenance window. Maintenance stays in that table. Left nav badges remain a variation, default Off. Bump to v1.22.',
  },
  {
    date: '2026-11-05',
    summary: 'Infrastructure notices use the current Kibana banner and callout layout.',
    details:
      'The old-to-new experience notice is an announcement banner (illustration, Take a tour, Revert in Advanced Settings, corner dismiss). The 10k entity limit is a compact warning callout with the icon beside the copy. Bump to v1.21.',
  },
  {
    date: '2026-11-04',
    summary:
      'K8s related resources, hex flyout actions, child dashboard preview stack, and push width fallback.',
    details:
      'Flyout Overview adds a Related resources panel (entity pivots vs count rows that apply inventory filters). Hex tooltips gain inventory-style actions and See details; related filters respect node names and full K8s inventory. Child flyouts dock beside the parent without double page push; opening a dashboard from the child closes the stack into a standalone preview flyout—Back restores parent, child, and each flyout tab. Push presentation disables page inset when flyouts reach size-l width (768px). Related count clicks keep a lone parent flyout open but close parent+child when stacked. Denser summary and golden-signal cards follow Display options density. Bump to v1.20.',
  },
  {
    date: '2026-11-03',
    summary:
      'Pod Kubernetes Events table: newest-first order, column layout, and wrapped messages.',
    details:
      'Events stay sorted most recent at top. Table uses auto layout with room for Type badges and the event count badge without clipping; Message column wraps long text. Bump to v1.19.',
  },
  {
    date: '2026-11-02',
    summary: 'Scrollable prototype variation popover with pinned settings tabs.',
    details:
      'Cap popover height and scroll Settings/About body so Prototype settings and About the prototype tabs stay visible as dimensions grow. Bump to v1.18.',
  },
  {
    date: '2026-11-02',
    summary:
      'Push flyout default, Entity terminology, pod runtime tabs, and inventory toolbar wrap.',
    details:
      'Flyout presentation defaults to Push with full-page inventory inset (list/hex, detail page, dashboard preview). Product copy uses Entity/Entities; filters and group-by use Entity category/type labels. Hosts and Kubernetes inventory can group by APM Service name and group; pods get APM services (empty when uncorrelated), Processes, and a Kubernetes Events tab (before Processes). Search toolbar wraps on narrow width; Max 3 days stays beside time controls when wrapped. Bump to v1.17.',
  },
  {
    date: '2026-10-27',
    summary:
      'Infrastructure nav badges, flyout polish, All resources category filters, and K8s hex stat locks.',
    details:
      'Left nav shows hollow inventory totals or danger alerting/total badges (10k cap), with click-through to active alerts. Flyout header alerts badge opens Alerts tab; Overview golden signals sit above Resource details; full-width time pickers on flyout and detail page; log document child flyout uses a link icon for copy link. All resources category filter exposes the same sub-filters as left-nav category pages (Hosts extras, K8s strip, type, Cloud provider). CronJob hex stats lock Failures to Last and Avg duration to Avg. Bump to v1.16.',
  },
  {
    date: '2026-10-27',
    summary:
      'Inventory defaults: Normal display density (not Compact) and 10 rows per table page; K8s list/hex type order and K8s Cluster-style labels aligned.',
    details:
      'Display options and page-size picker still offer Compact / Normal / Expanded and 10 / 25 / 50; choices persist in localStorage and saved views. Bump to v1.15.',
  },
  {
    date: '2026-10-22',
    summary:
      'Inventory summary KPI cards, hex display-options reset, and scoped K8s add-to-filter.',
    details:
      'List Inventory tab shows golden-signal-style summary cards (total resources, active alerts, no alert set up) with sparklines, click-to-filter via ?alertsFilter=, and neutral vs danger styling. Hex map Display options flyout is wider with Reset to defaults. Kubernetes grid Filter for and flyout Add to filter only on the K8s category page or All resources when the category filter is Kubernetes. Bump to v1.13.',
  },
  {
    date: '2026-10-22',
    summary: 'Compact golden signal tiles and K8s filter-for via facet dropdowns.',
    details:
      'Flyout and expanded Overview golden signal summary cards are shorter with balanced value/unit typography (Display options still scales density). Kubernetes grid “Filter for” sets page cluster/namespace/node/deployment dropdowns only—no search-bar pills and no “Filter out” cell action. Bump to v1.12.',
  },
  {
    date: '2026-10-22',
    summary: 'Left-nav inventory counts, alert dots, list defaults, and group-by label polish.',
    details:
      'Infrastructure nav shows inventoried totals in category titles and a clickable red dot when a category has active alerts (deep-links to ?alertsFilter=active on Inventory). Default list table page size is 25 for new views. Demo data keeps Databases and Storage free of firing alerts. Group resources by link lists locked levels (e.g. Category, Type on scoped pages). Bump to v1.11.',
  },
  {
    date: '2026-10-22',
    summary: 'Discover-style filter for / filter out on Kubernetes inventory list grids.',
    details:
      'ElasticOn data grids on cluster, namespace, node, and deployment columns (plus name on those resource tables): plus/minus cell actions update page K8s dropdowns or search-bar phrase chips. Wired through Security grouping (default table style) and Default list layout. Bump to v1.10.',
  },
  {
    date: '2026-10-21',
    summary: 'Cloud account KQL/column, K8s node host runtime tabs, and APM services labeling.',
    details:
      'Filter and column for ECS cloud.account.id / cloud.account.name on cloud resources; fix Cloud inventory scoping to provider-backed entities. Kubernetes nodes get APM services and Processes tabs (kubelet/CRI demo processes) while keeping the K8s-first Overview; rename the host runtime tab to “APM services” to avoid clashing with Kubernetes Services. Bump to v1.09.',
  },
  {
    date: '2026-10-21',
    summary: 'New/ classic UX toggle, shareable inventory URLs, and dashboard linking polish.',
    details:
      'Kebab “New experience” syncs with Advanced Settings (New infrastructure experience); classic screenshot overlay with transition modal; hi-res old Hosts asset; inventory state in ?inventory= URLs and nav saved-view links; saved-view viewMode restore; custom dashboards “Port resource name to dashboard” option and updated Create dashboard agent prompt. Bump to v1.08.',
  },
  {
    date: '2026-10-20',
    summary: 'Lazy sparklines, VM default metrics, and flyout icon fixes.',
    details:
      'Table sparklines load asynchronously (viewport-gated with staggered fade-in). Add default CPU/Memory/Disk columns for VM hosts table. Bump to v1.07.',
  },
  {
    date: '2026-10-16',
    summary: 'Flyout title icons match category icons for all entity types.',
    details:
      'Flyout header icon now resolves cloud sub-categories (Lambda → function, S3 → folderOpen, VPC/CDN → globe), networking types (Nginx, HAProxy, Envoy → globe), and Other (→ package). Icon always renders even when no EntityKind is resolved. Bump to v1.06.',
  },
  {
    date: '2026-10-16',
    summary:
      'Compact density font sizes, KQL alerts field, hex-map alert badges, collapsible groups, and UI polish.',
    details:
      'Flyout tables use smaller font in compact density (all tabs). Add "alerts" as a KQL search field (active / no_setup / no_active). Red alert-count badges on hex-map group headers (SubTypeRow, CategoryHeader, CloudProviderHeader, custom groups). Collapsible hex-map groups across all group types. Replace EuiLink buttons with plain anchors in flyout table cells for correct font-size inheritance. Remove left-nav notification dots (temporarily). Bump to v1.05.',
  },
  {
    date: '2026-10-15',
    summary: 'Add alert filter, nav badge counts, and page-level display density setting.',
    details:
      'Filter entities by alert status (with active alerts / no active alerts / no alert set up). Show alert counts as badges in the left nav per category. New Display options popover (Compact / Normal / Expanded) persisted in localStorage, controlling table density, data-grid cell padding/font size, and hex-map card panel padding. Reduce margins between hex blocks and chase vertical space across list view. Bump to v1.04.',
  },
  {
    date: '2026-10-15',
    summary: 'Add prototype About tab with change log, hex-map legend help, and inventory polish.',
    details:
      'Variation selector tabs (settings / about) with design disclaimer and scrollable change log; hex Color-by legends get info tips and metric (stat) labels; P95/P99 stats; Availability Zone group-by; column/flyout metric explanations; utilization wording; Create dashboard primary button. Group by control gets an info tip (nesting, examples, order matters). Bump to v1.03.',
  },
  {
    date: '2026-10-14',
    summary: 'Polish entity flyout dashboards, host runtime tabs, and the SLO table.',
    details:
      'Show the resource name on dashboard previews, give cloud machines Services and Processes, drop the SLO budget column, and open the agent from Create dashboard. Bump the prototype to v1.01.',
  },
  {
    date: '2026-10-12',
    summary: 'Polish ElasticOn inventory sharing, hex legend counts, and 10k+ host types.',
    details:
      'Make flyout state shareable with independent time range, show categorical hex legend counts, keep cloud host types and the truncation banner in the overflow profile, and use full entity type names in category type filters.',
  },
  {
    date: '2026-10-09',
    summary: 'Polish ElasticOn lab tour, more-actions menu, and prototype versioning.',
    details:
      'Add play-tour/revert actions, move reset into the variation selector, clarify list-first tour copy, and show prototype v1.00.',
  },
  {
    date: '2026-10-06',
    summary: 'Polish entity flyout, inventory, and K8s demo dashboards for Phase 1.',
    details:
      'Keep dashboard overlays when switching resources, remember tabs, cap date-picker shortcuts, and seed alerting K8s entities with volume metrics.',
  },
  {
    date: '2026-10-06',
    summary: 'Add Environment and Region options to the inventory Group by dropdown.',
  },
  {
    date: '2026-10-02',
    summary: 'Harden inventory filters and saved-view change detection for Phase 1.',
    details:
      'Track all filter dimensions in the unsaved badge next to Save view, scope KQL fields (drop health in Phase 1), and align the type filter with the search bar.',
  },
  {
    date: '2026-10-02',
    summary:
      'Add Other nav category, dashboard thumbnail variation, and saved-views collapse/reorder.',
  },
  {
    date: '2026-10-02',
    summary: 'Polish entity-centric flyout alerts, services, and empty states.',
    details:
      'Make alert child flyouts resizable, add SLO/alert create CTAs when unset, align PayFlow inventory alert counts with curated tabs, and refresh the host services table.',
  },
  {
    date: '2026-10-01',
    summary:
      'Align entity-centric inventory with flyout alerts and pod phase, and scope search/group-by by category.',
  },
  {
    date: '2026-10-01',
    summary:
      'ElasticOn Phase 1: dashboard preview defaults, Messaging empty state, and flyout polish.',
    details:
      'Default Phase 1 to list + flyout preview, seed Messaging as the demo empty category with a deploy-safe Add data link, and align log document and dashboard preview flyouts with the parent.',
  },
  {
    date: '2026-09-29',
    summary: 'Latest and greatest.',
  },
  {
    date: '2026-09-28',
    summary:
      'ElasticOn: top-level category filter, remove per-section filters, flyout badge reorder with +N more.',
    details:
      'Category filter on All resources with sub-filters; remove per-section inline filters; flyout badges reorder to category → type → alerts with +N more; dedicated close/expand row; Metrics tab moved into Overview.',
  },
  {
    date: '2026-09-28',
    summary:
      'Phase 1: remove APM Services nav, relocate metrics to overview, add resource/alerts labels to list view.',
    details:
      'Remove APM Services from ElasticOn nav; relocate charts into Overview golden signals; add Resources / Resources with alerts labels on list badges.',
  },
  {
    date: '2026-09-26',
    summary: 'Fix Dashboard crash: remove uiSettings TIMEPICKER_QUICK_RANGES override.',
    details:
      'Synchronous uiSettings.set() for quick-select presets bled into Dashboard/Discover and crashed QueryBarTopRow. Removed the override and added a one-time repair for corrupted persisted values; Max 3 days validation stays component-scoped.',
  },
  {
    date: '2026-09-25',
    summary: 'List view: sparkline variety & smoothing, K8s workload metrics, column tweaks.',
    details:
      'Richer sparkline shapes with smooth curves; ReplicaSet/StatefulSet/DaemonSet/CronJob metrics and color-by; environment/region off by default; equal-width columns.',
  },
];

type PopoverTabId = 'settings' | 'about';

// ---------------------------------------------------------------------------
// Per-dimension row
// ---------------------------------------------------------------------------

const DimensionRow = ({
  dimension,
  activeOptionId,
  onChange,
}: {
  dimension: VariationDimension;
  activeOptionId: string;
  onChange: (dimensionId: string, optionId: string) => void;
}) => {
  const buttonGroupOptions = useMemo(
    () =>
      dimension.options.map((opt) => ({
        id: opt.id,
        label: opt.label,
      })),
    [dimension.options]
  );

  const handleChange = useCallback(
    (optionId: string) => onChange(dimension.id, optionId),
    [dimension.id, onChange]
  );

  const activeDescription = dimension.options.find((opt) => opt.id === activeOptionId)?.description;

  return (
    <EuiFormRow label={dimension.label} fullWidth>
      <>
        <EuiButtonGroup
          legend={dimension.label}
          options={buttonGroupOptions}
          idSelected={activeOptionId}
          onChange={handleChange}
          buttonSize="compressed"
          isFullWidth
        />
        {activeDescription ? (
          <EuiText
            size="xs"
            color="subdued"
            css={css`
              margin-top: 4px;
            `}
          >
            <p>{activeDescription}</p>
          </EuiText>
        ) : null}
      </>
    </EuiFormRow>
  );
};

// ---------------------------------------------------------------------------
// Seed K8s demo data button
// ---------------------------------------------------------------------------

const SeedDemoDataButton = () => {
  const { core } = useKibana();
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [result, setResult] = useState<string>('');

  const handleSeed = useCallback(async () => {
    setStatus('loading');
    setResult('');
    try {
      const resp = await core.http.post<{
        success: boolean;
        indexed: number;
        failed: number;
        hours: number;
        topology: {
          clusters: number;
          nodes: number;
          namespaces: number;
          deployments: number;
          pods: number;
        };
      }>('/internal/streams/entity_centric_lab/seed_k8s_data', {
        body: JSON.stringify({ hours: 8, intervalMinutes: 5, deleteExisting: true }),
      });
      if (resp.success) {
        setStatus('success');
        setResult(
          `${resp.indexed.toLocaleString()} docs over ${resp.hours}h — ` +
            `${resp.topology.clusters} clusters, ${resp.topology.nodes} nodes, ` +
            `${resp.topology.namespaces} ns, ${resp.topology.deployments} deploys, ` +
            `${resp.topology.pods} pods`
        );
      } else {
        setStatus('error');
        setResult(`${resp.indexed} ok, ${resp.failed} failed`);
      }
    } catch (e) {
      setStatus('error');
      setResult(e instanceof Error ? e.message : 'Unknown error');
    }
  }, [core.http]);

  return (
    <>
      <EuiHorizontalRule margin="s" />
      <EuiFormRow
        label="K8s dashboard data"
        fullWidth
        helpText={
          result ? (
            <EuiText size="xs" color={status === 'error' ? 'danger' : 'success'}>
              <p>{result}</p>
            </EuiText>
          ) : (
            <EuiText size="xs" color="subdued">
              <p>Seeds K8s resources with active alerts, including deployments.</p>
            </EuiText>
          )
        }
      >
        <EuiButton
          size="s"
          fullWidth
          iconType="download"
          isLoading={status === 'loading'}
          color={status === 'success' ? 'success' : 'primary'}
          onClick={handleSeed}
        >
          {status === 'loading' ? 'Seeding…' : status === 'success' ? 'Seeded ✓' : 'Seed demo data'}
        </EuiButton>
      </EuiFormRow>
    </>
  );
};

// ---------------------------------------------------------------------------
// Reset prototype state
// ---------------------------------------------------------------------------

/**
 * Purge all prototype-owned localStorage and sessionStorage keys, then
 * hard-reload. Every key we write is prefixed with `entityCentricLab.`,
 * `entityCentricLab_`, or `elasticOn_`, so the wipe is surgical.
 */
const resetPrototypeState = (): void => {
  const prefixes = ['entityCentricLab.', 'entityCentricLab_', 'elasticOn_'];
  const isOurs = (key: string) => prefixes.some((p) => key.startsWith(p));
  try {
    const lsKeys = Object.keys(localStorage).filter(isOurs);
    for (const key of lsKeys) localStorage.removeItem(key);
    const ssKeys = Object.keys(sessionStorage).filter(isOurs);
    for (const key of ssKeys) sessionStorage.removeItem(key);
  } catch {
    // Storage unavailable — the reload will still help.
  }
  window.location.reload();
};

const ResetPrototypeStateButton = () => (
  <>
    <EuiHorizontalRule margin="s" />
    <EuiFormRow
      label="Prototype state"
      fullWidth
      helpText={
        <EuiText size="xs" color="subdued">
          <p>Clears lab storage (saved views, tour flags, scenario progress) and reloads.</p>
        </EuiText>
      }
    >
      <EuiButton
        size="s"
        fullWidth
        iconType="refresh"
        color="text"
        onClick={resetPrototypeState}
        data-test-subj="entityCentricLabResetPrototypeState"
      >
        Reset prototype state
      </EuiButton>
    </EuiFormRow>
  </>
);

// ---------------------------------------------------------------------------
// About tab
// ---------------------------------------------------------------------------

const formatChangelogDate = (isoDate: string): string => {
  const [year, month, day] = isoDate.split('-').map(Number);
  if (!year || !month || !day) return isoDate;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
};

const AboutPrototypePanel = () => (
  <EuiFlexGroup direction="column" gutterSize="m">
    <EuiFlexItem grow={false}>
      <EuiText size="s">
        <p>
          <strong>This is a DESIGN prototype.</strong>
        </p>
        <p>
          Disclaimer: it uses an outdated version of Kibana so may not come with the latest and
          greatest components (flyout, banners). Use the latest version in the production code. If
          any ambiguity, please ask me (Nico).
        </p>
      </EuiText>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiHorizontalRule margin="none" />
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiText size="s">
        <strong>Change log</strong>
      </EuiText>
      <EuiSpacer size="s" />
      <EuiFlexGroup direction="column" gutterSize="s">
        {PROTOTYPE_CHANGELOG.map((entry) => (
          <EuiFlexItem key={`${entry.date}-${entry.summary}`} grow={false}>
            <EuiText size="xs">
              <p
                css={css`
                  margin-bottom: 0;
                `}
              >
                <strong>{formatChangelogDate(entry.date)}</strong>
                {' — '}
                {entry.summary}
              </p>
            </EuiText>
            {entry.details ? (
              <EuiText size="xs" color="subdued">
                <p
                  css={css`
                    margin-bottom: 0;
                    margin-top: 2px;
                  `}
                >
                  {entry.details}
                </p>
              </EuiText>
            ) : null}
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    </EuiFlexItem>
  </EuiFlexGroup>
);

// ---------------------------------------------------------------------------
// Floating switcher button + popover
// ---------------------------------------------------------------------------

const ANYONE_SCENARIO_IDS = ['default', 'mvp', 'ga', 'deprecated'];
const SPACE_SCENARIO_IDS = ['default', 'transition', 'banner-admin', 'banner-user'];

export const VariationSwitcher = () => {
  const { euiTheme } = useEuiTheme();
  const { get, set, isAtDefault, dimensions } = useVariationContext();
  const [isOpen, setIsOpen] = useState(false);
  const [selectedTab, setSelectedTab] = useState<PopoverTabId>('settings');
  const experienceSwitch = get('experienceSwitch');
  const scenario = get('scenario');

  // Anyone uses rollout stages. Space (admin) keeps the case studies.
  useEffect(() => {
    const allowed = experienceSwitch === 'personal' ? ANYONE_SCENARIO_IDS : SPACE_SCENARIO_IDS;
    if (allowed.includes(scenario)) return;
    set('scenario', 'default');
  }, [experienceSwitch, scenario, set]);

  const visibleDimensions = useMemo(
    () =>
      dimensions.map((dim) => {
        if (dim.id !== 'scenario') return dim;
        const allowed = experienceSwitch === 'personal' ? ANYONE_SCENARIO_IDS : SPACE_SCENARIO_IDS;
        return {
          ...dim,
          options: dim.options
            .filter((opt) => allowed.includes(opt.id))
            .map((opt) =>
              experienceSwitch === 'personal' && opt.id === 'default'
                ? {
                    ...opt,
                    label: 'New, old is deprecated',
                    description: 'New experience only. No way back from the three dots menu.',
                  }
                : opt
            ),
        };
      }),
    [dimensions, experienceSwitch]
  );

  const toggle = useCallback(() => setIsOpen((prev) => !prev), []);
  const close = useCallback(() => setIsOpen(false), []);

  // Highlight the button when any dimension is non-default, so the user
  // knows the prototype is in a non-standard configuration.
  const hasNonDefault = dimensions.some((dim) => !isAtDefault(dim.id));

  return (
    <div
      css={css`
        position: fixed;
        bottom: ${euiTheme.size.l};
        right: ${euiTheme.size.l};
        z-index: ${euiTheme.levels.flyout - 1};
      `}
    >
      <EuiPopover
        button={
          <EuiButtonIcon
            iconType="flask"
            aria-label="Prototype variations"
            display={hasNonDefault ? 'fill' : 'base'}
            color={hasNonDefault ? 'accent' : 'text'}
            size="m"
            onClick={toggle}
            css={css`
              border-radius: 50%;
              box-shadow: ${
                euiTheme.levels.flyout > 0 ? `0 2px 8px ${euiTheme.colors.shadow}` : 'none'
              };
            `}
          />
        }
        isOpen={isOpen}
        closePopover={close}
        anchorPosition="upRight"
        panelPaddingSize="m"
        css={css`
          & .euiPopover__anchor {
            display: flex;
          }
        `}
      >
        <div
          css={css`
            min-width: 280px;
            max-width: min(420px, calc(100vw - ${euiTheme.size.l} * 2));
            display: flex;
            flex-direction: column;
            max-height: min(75vh, calc(100vh - ${euiTheme.size.l} * 3));
          `}
        >
          <EuiFlexGroup
            alignItems="center"
            justifyContent="spaceBetween"
            gutterSize="s"
            responsive={false}
            css={css`
              flex-shrink: 0;
            `}
          >
            <EuiFlexItem grow={true}>
              <EuiTabs size="s" bottomBorder={false}>
                <EuiTab
                  isSelected={selectedTab === 'settings'}
                  onClick={() => setSelectedTab('settings')}
                  data-test-subj="entityCentricLabPrototypeSettingsTab"
                >
                  Prototype settings
                </EuiTab>
                <EuiTab
                  isSelected={selectedTab === 'about'}
                  onClick={() => setSelectedTab('about')}
                  data-test-subj="entityCentricLabAboutPrototypeTab"
                >
                  About the prototype
                </EuiTab>
              </EuiTabs>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                <span data-test-subj="entityCentricLabPrototypeVersion">v{PROTOTYPE_VERSION}</span>
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiHorizontalRule
            margin="s"
            css={css`
              flex-shrink: 0;
            `}
          />
          <div
            css={css`
              flex: 1 1 auto;
              min-height: 0;
              overflow-x: hidden;
              overflow-y: auto;
              -webkit-overflow-scrolling: touch;
            `}
            data-test-subj="entityCentricLabPrototypePanelScroll"
          >
            {selectedTab === 'settings' ? (
              <EuiFlexGroup direction="column" gutterSize="m">
                {visibleDimensions.map((dim) => (
                  <EuiFlexItem key={dim.id} grow={false}>
                    <DimensionRow dimension={dim} activeOptionId={get(dim.id)} onChange={set} />
                  </EuiFlexItem>
                ))}
                <EuiFlexItem grow={false}>
                  <SeedDemoDataButton />
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <ResetPrototypeStateButton />
                </EuiFlexItem>
              </EuiFlexGroup>
            ) : (
              <AboutPrototypePanel />
            )}
          </div>
        </div>
      </EuiPopover>
    </div>
  );
};

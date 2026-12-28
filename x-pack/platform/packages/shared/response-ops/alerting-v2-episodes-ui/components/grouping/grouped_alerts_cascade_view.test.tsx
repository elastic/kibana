/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import { ALERT_EPISODE_STATUS } from '@kbn/alerting-v2-schemas';
import type { EpisodeAction } from '../../actions';
import type { AlertEpisode } from '../../queries/episodes_query';
import {
  ALERT_GROUP_BY_PRESET,
  NULL_GROUP_KEY,
  NULL_GROUP_LABEL,
  UNGROUPED_GROUP_KEY,
  type AlertGroupNode,
} from '../../utils/alert_grouping';
import {
  GroupedAlertsCascadeView,
  type GroupedAlertsCascadeViewProps,
} from './grouped_alerts_cascade_view';
import { setUpDataCascadeJsdomLayout } from './data_cascade_test_setup';

const makeAlert = (id: string): AlertEpisode => ({
  '@timestamp': '2026-01-01T00:00:00.000Z',
  'episode.id': id,
  'episode.status': ALERT_EPISODE_STATUS.ACTIVE,
  'rule.id': 'rule-1',
  group_hash: `gh-${id}`,
  first_timestamp: '2026-01-01T00:00:00.000Z',
  last_timestamp: '2026-01-01T00:00:00.000Z',
  duration: 0,
});

const makeAction = (
  id: string,
  displayName: string,
  overrides: Partial<EpisodeAction> = {}
): EpisodeAction => ({
  id,
  order: 10,
  displayName,
  iconType: 'checkCircle',
  enforcesOwnPrivileges: false,
  isCompatible: () => true,
  execute: jest.fn().mockResolvedValue(undefined),
  ...overrides,
});

const makeGroups = (): AlertGroupNode[] => [
  {
    id: '0:rule:r1',
    field: ALERT_GROUP_BY_PRESET.RULE,
    level: 0,
    key: 'rule:r1',
    label: 'High CPU',
    ruleId: 'r1',
    count: 2,
    alerts: [makeAlert('alert-1'), makeAlert('alert-2')],
    children: [],
  },
  {
    id: '0:rule:r2',
    field: ALERT_GROUP_BY_PRESET.RULE,
    level: 0,
    key: 'rule:r2',
    label: 'Low disk',
    ruleId: 'r2',
    count: 1,
    alerts: [makeAlert('alert-3')],
    children: [],
  },
];

const renderView = (props: Partial<GroupedAlertsCascadeViewProps> = {}) => {
  const renderLeafTable =
    props.renderLeafTable ??
    jest.fn((alerts: AlertEpisode[], node: AlertGroupNode) => (
      <div data-test-subj={`leaf-${node.key}`}>Leaf rows: {alerts.length}</div>
    ));

  const ui = (overrides: Partial<GroupedAlertsCascadeViewProps>) => (
    <EuiProvider colorMode="light">
      <I18nProvider>
        <div style={{ height: 800, width: 1200 }}>
          <GroupedAlertsCascadeView
            groups={makeGroups()}
            groupBy={[ALERT_GROUP_BY_PRESET.RULE]}
            totalAlertsCount={3}
            isAlertListCapped={false}
            fetchSize={1000}
            isLoading={false}
            isLoadingRules={false}
            rulesCache={{}}
            renderLeafTable={renderLeafTable}
            {...props}
            {...overrides}
          />
        </div>
      </I18nProvider>
    </EuiProvider>
  );

  const utils = render(ui({}));
  return {
    ...utils,
    renderLeafTable,
    rerenderWith: (o: Partial<GroupedAlertsCascadeViewProps>) => utils.rerender(ui(o)),
  };
};

describe('GroupedAlertsCascadeView', () => {
  let tearDownJsdomLayout: (() => void) | undefined;

  beforeAll(() => {
    tearDownJsdomLayout = setUpDataCascadeJsdomLayout();
  });

  afterAll(() => {
    tearDownJsdomLayout?.();
  });

  it('renders the custom toolbar and one cascade row per top-level group', async () => {
    renderView({
      groupBySelector: <button data-test-subj="mockGroupBySelector">Group by</button>,
      columnControl: <button data-test-subj="mockColumnControl">Columns</button>,
      columnSortingControl: <button data-test-subj="mockSortControl">Sort fields</button>,
      displayControl: <button data-test-subj="mockDisplayControl">Display</button>,
      renderAdditionalToolbarControls: () => (
        <button data-test-subj="mockExtraToolbar">Reset</button>
      ),
    });

    expect(screen.getByTestId('alertsCascadeViewToolbar')).toBeInTheDocument();
    expect(screen.getByTestId('alertEpisodesItemCount')).toHaveTextContent('Showing 3 alerts');
    expect(screen.getByTestId('alertEpisodesGroupCount')).toHaveTextContent('2 groups');
    expect(screen.getByTestId('mockGroupBySelector')).toBeInTheDocument();
    expect(screen.getByTestId('mockColumnControl')).toBeInTheDocument();
    expect(screen.getByTestId('mockSortControl')).toBeInTheDocument();
    expect(screen.getByTestId('mockDisplayControl')).toBeInTheDocument();
    expect(screen.getByTestId('mockExtraToolbar')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('High CPU')).toBeInTheDocument();
    });
    expect(screen.getByText('Low disk')).toBeInTheDocument();
    expect(screen.getAllByTestId('alertsGroupAlertCount-0')[0]).toHaveTextContent('Alerts:2');
  });

  it('shows the capped alert count label when the alert list is capped', () => {
    renderView({ isAlertListCapped: true, fetchSize: 500 });
    expect(screen.getByTestId('alertEpisodesItemCount')).toHaveTextContent(
      'Showing first 500 alerts'
    );
  });

  it('lazily mounts the leaf table only once a group is expanded', async () => {
    const { renderLeafTable } = renderView();

    await waitFor(() => expect(screen.getByText('High CPU')).toBeInTheDocument());
    expect(renderLeafTable).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('toggle-row-0:rule:r1-button'));

    await waitFor(() => {
      expect(screen.getByTestId('leaf-rule:r1')).toHaveTextContent('Leaf rows: 2');
    });
    expect(renderLeafTable).toHaveBeenCalledTimes(1);
  });

  it('renders nested group levels with field prefixes and subgroup counts', async () => {
    const childNode: AlertGroupNode = {
      id: '0:rule:r1/1:value:prod',
      field: 'data.env',
      level: 1,
      key: 'value:prod',
      label: 'prod',
      count: 1,
      alerts: [makeAlert('alert-nested')],
      children: [],
    };
    const parentNode: AlertGroupNode = {
      id: '0:rule:r1',
      field: ALERT_GROUP_BY_PRESET.RULE,
      level: 0,
      key: 'rule:r1',
      label: 'Alpha Rule',
      ruleId: 'r1',
      count: 1,
      alerts: [],
      children: [childNode],
    };

    const { renderLeafTable } = renderView({
      groups: [parentNode],
      groupBy: [ALERT_GROUP_BY_PRESET.RULE, 'data.env'],
      totalAlertsCount: 1,
    });

    await waitFor(() => expect(screen.getByText('Alpha Rule')).toBeInTheDocument());
    expect(screen.getByTestId('alertsGroupFieldPrefix')).toHaveTextContent('Rule:');
    expect(screen.getByTestId('alertsGroupSubgroupCount-0')).toHaveTextContent('Groups:1');
    expect(screen.getByTestId('alertsGroupAlertCount-0')).toHaveTextContent('Alerts:1');
    expect(screen.queryByText('prod')).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('toggle-row-0:rule:r1-button'));
    await waitFor(() => expect(screen.getByText('prod')).toBeInTheDocument());
    expect(renderLeafTable).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('toggle-row-0:rule:r1/1:value:prod-button'));
    await waitFor(() => expect(renderLeafTable).toHaveBeenCalledTimes(1));
    expect(renderLeafTable).toHaveBeenCalledWith(
      [makeAlert('alert-nested')],
      childNode,
      expect.objectContaining({
        cellId: expect.any(String),
        rowIndex: expect.any(Number),
        virtualizerController: expect.objectContaining({
          connect: expect.any(Function),
        }),
      })
    );
  });

  it('keeps multiple top-level groups open at once', async () => {
    renderView();

    await waitFor(() => expect(screen.getByText('High CPU')).toBeInTheDocument());

    await userEvent.click(screen.getByTestId('toggle-row-0:rule:r1-button'));
    await waitFor(() => expect(screen.getByTestId('leaf-rule:r1')).toBeInTheDocument());

    await userEvent.click(screen.getByTestId('toggle-row-0:rule:r2-button'));
    await waitFor(() => expect(screen.getByTestId('leaf-rule:r2')).toBeInTheDocument());

    expect(screen.getByTestId('leaf-rule:r1')).toBeInTheDocument();
  });

  it('renders specialized group headers for null, ungrouped, group tags, source, and loading rules', async () => {
    const groups: AlertGroupNode[] = [
      {
        id: '0:null',
        field: 'data.env',
        level: 0,
        key: NULL_GROUP_KEY,
        label: NULL_GROUP_LABEL,
        isNullGroup: true,
        count: 1,
        alerts: [makeAlert('a-null')],
        children: [],
      },
      {
        id: '0:ungrouped',
        field: ALERT_GROUP_BY_PRESET.GROUP,
        level: 0,
        key: UNGROUPED_GROUP_KEY,
        label: 'Ungrouped',
        isUngrouped: true,
        count: 1,
        alerts: [makeAlert('a-ungrouped')],
        children: [],
      },
      {
        id: '0:entity',
        field: ALERT_GROUP_BY_PRESET.GROUP,
        level: 0,
        key: 'group:host',
        label: 'host.name: web-1',
        groupingFields: ['host.name'],
        groupingData: { 'host.name': 'web-1' },
        count: 1,
        alerts: [makeAlert('a-entity')],
        children: [],
      },
      {
        id: '0:source',
        field: ALERT_GROUP_BY_PRESET.SOURCE,
        level: 0,
        key: 'source:universal',
        label: 'Universal',
        sourceMeta: { sourceId: undefined },
        count: 1,
        alerts: [makeAlert('a-source')],
        children: [],
      },
      {
        id: '0:rule-loading',
        field: ALERT_GROUP_BY_PRESET.RULE,
        level: 0,
        key: 'rule:abcdef123456',
        label: 'abcdef1',
        ruleId: 'abcdef123456',
        count: 1,
        alerts: [makeAlert('a-rule')],
        children: [],
      },
    ];

    renderView({
      groups,
      groupBy: ['data.env'],
      totalAlertsCount: 5,
      isLoadingRules: true,
      rulesCache: {},
    });

    await waitFor(() => {
      expect(screen.getByTestId('alertsNullGroupTitle')).toHaveTextContent('--');
    });
    expect(screen.getByTestId('alertsNullGroupIcon')).toBeInTheDocument();
    expect(screen.getByTestId('alertsUngroupedTitle')).toHaveTextContent('Ungrouped');
    expect(screen.getByTestId('alertsUngroupedIcon')).toBeInTheDocument();
    expect(screen.getByTestId('alertsGroupHeaderGroupingTags')).toHaveTextContent('web-1');
    expect(screen.getByTestId('episodeSourceCell')).toBeInTheDocument();
    expect(screen.getByTestId('alertsRuleGroupLoading')).toBeInTheDocument();
  });

  it('renders the toolbar and empty prompt when there are no groups', () => {
    renderView({
      groups: [],
      totalAlertsCount: 0,
      groupBySelector: <button data-test-subj="mockGroupBySelector">Group by</button>,
      renderAdditionalToolbarControls: () => (
        <button data-test-subj="mockExtraToolbar">Reset</button>
      ),
    });

    expect(screen.getByTestId('alertsCascadeViewToolbar')).toBeInTheDocument();
    expect(screen.getByTestId('mockGroupBySelector')).toBeInTheDocument();
    expect(screen.getByTestId('mockExtraToolbar')).toBeInTheDocument();
    expect(screen.getByTestId('alertsCascadeViewEmpty')).toBeInTheDocument();
  });

  it('renders a single Take action menu button with all bulk actions in a context menu', async () => {
    const ack = makeAction('ACK', 'Acknowledge');
    const snooze = makeAction('SNOOZE', 'Snooze');
    const resolve = makeAction('RESOLVE', 'Resolve');
    const editTags = makeAction('EDIT_TAGS', 'Edit tags');
    const singleOnly = makeAction('SINGLE_ONLY', 'Single only', { supportsBulk: false });
    const incompatible = makeAction('INCOMPATIBLE', 'Incompatible', {
      isCompatible: () => false,
    });
    const bulkDisabled = makeAction('BULK_DISABLED', 'Bulk disabled', {
      getBulkDisabledReason: () => 'Not supported for mixed sources',
    });
    const onActionSuccess = jest.fn();

    const groups = makeGroups();
    renderView({
      groups,
      actions: [ack, snooze, resolve, editTags, singleOnly, incompatible, bulkDisabled],
      onActionSuccess,
    });

    const takeActionButton = await screen.findByTestId('alertsGroupTakeActionButton-0:rule:r1');
    expect(takeActionButton).toHaveTextContent('Take action');
    expect(takeActionButton).toHaveAttribute('aria-label', 'Take action for High CPU');
    expect(screen.queryByTestId('alertsGroupAction-0:rule:r1-ACK')).not.toBeInTheDocument();

    await userEvent.click(takeActionButton);

    expect(await screen.findByTestId('alertsGroupAction-0:rule:r1-ACK')).toBeEnabled();
    expect(screen.getByTestId('alertsGroupAction-0:rule:r1-SNOOZE')).toBeEnabled();
    expect(screen.getByTestId('alertsGroupAction-0:rule:r1-RESOLVE')).toBeEnabled();
    expect(screen.getByTestId('alertsGroupAction-0:rule:r1-EDIT_TAGS')).toBeEnabled();
    expect(screen.getByTestId('alertsGroupAction-0:rule:r1-BULK_DISABLED')).toBeDisabled();
    expect(screen.queryByTestId('alertsGroupAction-0:rule:r1-SINGLE_ONLY')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('alertsGroupAction-0:rule:r1-INCOMPATIBLE')
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('alertsGroupAction-0:rule:r1-ACK'));
    expect(ack.execute).toHaveBeenCalledWith({
      episodes: groups[0].alerts,
      onSuccess: onActionSuccess,
    });
    expect(screen.queryByTestId('alertsGroupTakeActionMenu')).not.toBeInTheDocument();
  });

  it('hides the Take action button when no bulk actions are compatible for a group', async () => {
    const incompatible = makeAction('INCOMPATIBLE', 'Incompatible', {
      isCompatible: () => false,
    });
    renderView({ actions: [incompatible] });

    await waitFor(() => expect(screen.getByText('High CPU')).toBeInTheDocument());
    expect(screen.queryByTestId('alertsGroupTakeActionButton-0:rule:r1')).not.toBeInTheDocument();
  });

  it('collects descendant alerts when running an action from Take action on a parent group', async () => {
    const alertProd = makeAlert('alert-prod');
    const alertStaging = makeAlert('alert-staging');
    const parent: AlertGroupNode = {
      id: '0:rule:r1',
      field: ALERT_GROUP_BY_PRESET.RULE,
      level: 0,
      key: 'rule:r1',
      label: 'Alpha Rule',
      ruleId: 'r1',
      count: 2,
      alerts: [],
      children: [
        {
          id: '0:rule:r1/1:value:prod',
          field: 'data.env',
          level: 1,
          key: 'value:prod',
          label: 'prod',
          count: 1,
          alerts: [alertProd],
          children: [],
        },
        {
          id: '0:rule:r1/1:value:staging',
          field: 'data.env',
          level: 1,
          key: 'value:staging',
          label: 'staging',
          count: 1,
          alerts: [alertStaging],
          children: [],
        },
      ],
    };

    const ack = makeAction('ACK', 'Acknowledge');
    const onActionSuccess = jest.fn();

    renderView({
      groups: [parent],
      groupBy: [ALERT_GROUP_BY_PRESET.RULE, 'data.env'],
      totalAlertsCount: 2,
      actions: [ack],
      onActionSuccess,
    });

    await userEvent.click(await screen.findByTestId('alertsGroupTakeActionButton-0:rule:r1'));
    await userEvent.click(await screen.findByTestId('alertsGroupAction-0:rule:r1-ACK'));
    expect(ack.execute).toHaveBeenCalledWith({
      episodes: [alertProd, alertStaging],
      onSuccess: onActionSuccess,
    });
  });

  it('resets expansion cleanly when groupBy order changes so nested rows expand instead of collapsing their parent', async () => {
    const alert = makeAlert('alert-reorder');
    const initialGroups: AlertGroupNode[] = [
      {
        id: '0:rule:r1',
        field: ALERT_GROUP_BY_PRESET.RULE,
        level: 0,
        key: 'rule:r1',
        label: 'Alpha Rule',
        ruleId: 'r1',
        count: 1,
        alerts: [],
        children: [
          {
            id: '0:rule:r1/1:value:prod',
            field: 'data.env',
            level: 1,
            key: 'value:prod',
            label: 'prod',
            count: 1,
            alerts: [],
            children: [
              {
                id: '0:rule:r1/1:value:prod/2:source:universal',
                field: ALERT_GROUP_BY_PRESET.SOURCE,
                level: 2,
                key: 'source:universal',
                label: 'Universal',
                sourceMeta: { sourceId: undefined },
                count: 1,
                alerts: [alert],
                children: [],
              },
            ],
          },
        ],
      },
    ];
    const reorderedGroups: AlertGroupNode[] = [
      {
        id: '0:rule:r1',
        field: ALERT_GROUP_BY_PRESET.RULE,
        level: 0,
        key: 'rule:r1',
        label: 'Alpha Rule',
        ruleId: 'r1',
        count: 1,
        alerts: [],
        children: [
          {
            id: '0:rule:r1/1:source:universal',
            field: ALERT_GROUP_BY_PRESET.SOURCE,
            level: 1,
            key: 'source:universal',
            label: 'Universal',
            sourceMeta: { sourceId: undefined },
            count: 1,
            alerts: [],
            children: [
              {
                id: '0:rule:r1/1:source:universal/2:value:prod',
                field: 'data.env',
                level: 2,
                key: 'value:prod',
                label: 'prod',
                count: 1,
                alerts: [alert],
                children: [],
              },
            ],
          },
        ],
      },
    ];

    const { rerenderWith } = renderView({
      groups: initialGroups,
      groupBy: [ALERT_GROUP_BY_PRESET.RULE, 'data.env', ALERT_GROUP_BY_PRESET.SOURCE],
      totalAlertsCount: 1,
    });

    await userEvent.click(await screen.findByTestId('toggle-row-0:rule:r1-button'));
    expect(await screen.findByText('prod')).toBeInTheDocument();

    rerenderWith({
      groups: reorderedGroups,
      groupBy: [ALERT_GROUP_BY_PRESET.RULE, ALERT_GROUP_BY_PRESET.SOURCE, 'data.env'],
      totalAlertsCount: 1,
    });

    await waitFor(() => {
      expect(screen.queryByTestId('toggle-row-0:rule:r1/1:source:universal-button')).toBeNull();
    });

    await userEvent.click(await screen.findByTestId('toggle-row-0:rule:r1-button'));
    await userEvent.click(
      await screen.findByTestId('toggle-row-0:rule:r1/1:source:universal-button')
    );
    await userEvent.click(
      await screen.findByTestId('toggle-row-0:rule:r1/1:source:universal/2:value:prod-button')
    );
    expect(await screen.findByTestId('leaf-value:prod')).toHaveTextContent('Leaf rows: 1');
  });

  it('preserves expanded rows and updates leaf tables in place when groups refresh with the same structure', async () => {
    const makeTree = (alerts: AlertEpisode[], label = 'Alpha Rule'): AlertGroupNode[] => [
      {
        id: '0:rule:r1',
        field: ALERT_GROUP_BY_PRESET.RULE,
        level: 0,
        key: 'rule:r1',
        label,
        ruleId: 'r1',
        count: alerts.length,
        alerts: [],
        children: [
          {
            id: '0:rule:r1/1:source:universal',
            field: ALERT_GROUP_BY_PRESET.SOURCE,
            level: 1,
            key: 'source:universal',
            label: 'Universal',
            sourceMeta: { sourceId: undefined },
            count: alerts.length,
            alerts,
            children: [],
          },
        ],
      },
    ];

    const onLeafUnmount = jest.fn();
    const TrackingLeaf = ({ alerts, groupKey }: { alerts: AlertEpisode[]; groupKey: string }) => {
      React.useEffect(() => onLeafUnmount, []);
      return (
        <div data-test-subj={`leaf-${groupKey}`}>
          {alerts.map((alert) => `${alert['episode.id']}:${alert['episode.status']}`).join(',')}
        </div>
      );
    };

    const { rerenderWith } = renderView({
      groups: makeTree([makeAlert('alert-1')]),
      groupBy: [ALERT_GROUP_BY_PRESET.RULE, ALERT_GROUP_BY_PRESET.SOURCE],
      totalAlertsCount: 1,
      renderLeafTable: (alerts, groupNode) => (
        <TrackingLeaf alerts={alerts} groupKey={groupNode.key} />
      ),
    });

    await userEvent.click(await screen.findByTestId('toggle-row-0:rule:r1-button'));
    await userEvent.click(
      await screen.findByTestId('toggle-row-0:rule:r1/1:source:universal-button')
    );
    expect(await screen.findByTestId('leaf-source:universal')).toHaveTextContent('alert-1:active');

    rerenderWith({
      groups: makeTree(
        [{ ...makeAlert('alert-1'), 'episode.status': 'inactive' }, makeAlert('alert-2')],
        'Alpha Rule Updated'
      ),
      groupBy: [ALERT_GROUP_BY_PRESET.RULE, ALERT_GROUP_BY_PRESET.SOURCE],
      totalAlertsCount: 2,
      renderLeafTable: (alerts, groupNode) => (
        <TrackingLeaf alerts={alerts} groupKey={groupNode.key} />
      ),
    });

    expect(await screen.findByTestId('leaf-source:universal')).toHaveTextContent(
      'alert-1:inactive,alert-2:active'
    );
    expect(screen.getAllByText('Alpha Rule Updated').length).toBeGreaterThan(0);
    expect(onLeafUnmount).not.toHaveBeenCalled();
  });

  it('preserves expanded surviving rows when a refresh adds or removes groups within the same groupBy', async () => {
    const ruleAGroup = (alerts: AlertEpisode[]): AlertGroupNode => ({
      id: '0:rule:r1',
      field: ALERT_GROUP_BY_PRESET.RULE,
      level: 0,
      key: 'rule:r1',
      label: 'Alpha Rule',
      ruleId: 'r1',
      count: alerts.length,
      alerts: [],
      children: [
        {
          id: '0:rule:r1/1:source:universal',
          field: ALERT_GROUP_BY_PRESET.SOURCE,
          level: 1,
          key: 'source:universal',
          label: 'Universal',
          sourceMeta: { sourceId: undefined },
          count: alerts.length,
          alerts,
          children: [],
        },
        {
          id: '0:rule:r1/1:source:classic',
          field: ALERT_GROUP_BY_PRESET.SOURCE,
          level: 1,
          key: 'source:classic',
          label: 'Classic',
          sourceMeta: { sourceId: 'classic' },
          count: 1,
          alerts: [makeAlert('alert-classic')],
          children: [],
        },
      ],
    });
    const ruleBGroup: AlertGroupNode = {
      id: '0:rule:r2',
      field: ALERT_GROUP_BY_PRESET.RULE,
      level: 0,
      key: 'rule:r2',
      label: 'Beta Rule',
      ruleId: 'r2',
      count: 1,
      alerts: [],
      children: [
        {
          id: '0:rule:r2/1:source:universal',
          field: ALERT_GROUP_BY_PRESET.SOURCE,
          level: 1,
          key: 'source:universal',
          label: 'Universal',
          sourceMeta: { sourceId: undefined },
          count: 1,
          alerts: [makeAlert('alert-b')],
          children: [],
        },
      ],
    };

    const { rerenderWith } = renderView({
      groups: [ruleAGroup([makeAlert('alert-a1')]), ruleBGroup],
      groupBy: [ALERT_GROUP_BY_PRESET.RULE, ALERT_GROUP_BY_PRESET.SOURCE],
      totalAlertsCount: 3,
    });

    await userEvent.click(await screen.findByTestId('toggle-row-0:rule:r1-button'));
    await userEvent.click(
      await screen.findByTestId('toggle-row-0:rule:r1/1:source:universal-button')
    );
    expect(await screen.findByTestId('leaf-source:universal')).toHaveTextContent('Leaf rows: 1');

    rerenderWith({
      groups: [ruleAGroup([makeAlert('alert-a1'), makeAlert('alert-a2')])],
      groupBy: [ALERT_GROUP_BY_PRESET.RULE, ALERT_GROUP_BY_PRESET.SOURCE],
      totalAlertsCount: 3,
    });

    expect(await screen.findByTestId('leaf-source:universal')).toHaveTextContent('Leaf rows: 2');
    expect(screen.queryByTestId('toggle-row-0:rule:r2-button')).toBeNull();

    await userEvent.click(
      await screen.findByTestId('toggle-row-0:rule:r1/1:source:classic-button')
    );
    expect(await screen.findByTestId('leaf-source:classic')).toHaveTextContent('Leaf rows: 1');
    expect(screen.getAllByTestId('toggle-row-0:rule:r1-button')[0]).toHaveAttribute(
      'aria-label',
      'Collapse row'
    );
  });
});

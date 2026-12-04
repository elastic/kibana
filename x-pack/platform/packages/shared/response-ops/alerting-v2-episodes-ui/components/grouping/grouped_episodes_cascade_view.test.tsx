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
import type { EpisodeGroupNode } from '../../utils/episode_grouping';
import {
  GroupedEpisodesCascadeView,
  type GroupedEpisodesCascadeViewProps,
} from './grouped_episodes_cascade_view';
import { setUpDataCascadeJsdomLayout } from './data_cascade_test_setup';

const makeEpisode = (id: string): AlertEpisode => ({
  '@timestamp': '2026-01-01T00:00:00.000Z',
  'episode.id': id,
  'episode.status': ALERT_EPISODE_STATUS.ACTIVE,
  'rule.id': 'rule-1',
  group_hash: `gh-${id}`,
  first_timestamp: '2026-01-01T00:00:00.000Z',
  last_timestamp: '2026-01-01T00:00:00.000Z',
  duration: 0,
});

const makeGroups = (): EpisodeGroupNode[] => [
  {
    id: '0:rule:r1',
    field: 'rule',
    level: 0,
    key: 'rule:r1',
    label: 'High CPU',
    ruleId: 'r1',
    count: 2,
    episodes: [makeEpisode('ep-1'), makeEpisode('ep-2')],
    children: [],
  },
  {
    id: '0:rule:r2',
    field: 'rule',
    level: 0,
    key: 'rule:r2',
    label: 'Low disk',
    ruleId: 'r2',
    count: 1,
    episodes: [makeEpisode('ep-3')],
    children: [],
  },
];

const renderView = (props: Partial<GroupedEpisodesCascadeViewProps> = {}) => {
  const renderLeafTable =
    props.renderLeafTable ??
    jest.fn((episodes: AlertEpisode[], node: EpisodeGroupNode) => (
      <div data-test-subj={`leaf-${node.key}`}>Leaf rows: {episodes.length}</div>
    ));

  const ui = (overrides: Partial<GroupedEpisodesCascadeViewProps>) => (
    <EuiProvider colorMode="light">
      <I18nProvider>
        <div style={{ height: 800, width: 1200 }}>
          <GroupedEpisodesCascadeView
            groups={makeGroups()}
            groupBy={['rule']}
            totalAlertsCount={3}
            isEpisodeListCapped={false}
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
    rerenderWith: (o: Partial<GroupedEpisodesCascadeViewProps>) => utils.rerender(ui(o)),
  };
};

describe('GroupedEpisodesCascadeView (DataCascade spike)', () => {
  beforeAll(() => {
    setUpDataCascadeJsdomLayout();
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

    expect(screen.getByTestId('episodesCascadeViewToolbar')).toBeInTheDocument();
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
    expect(screen.getAllByTestId('episodesGroupAlertCount-0')[0]).toHaveTextContent('Alerts:2');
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

  /**
   * The limitation this spike exists to measure: the episodes query refetches on every alert
   * mutation and poll, producing a new `groups` array identity each time, and the cascade wipes
   * its table state on that change.
   */
  it('leaves expanded groups open but empty when a refetch produces a new groups array', async () => {
    const { rerenderWith } = renderView();

    await waitFor(() => expect(screen.getByText('High CPU')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('toggle-row-0:rule:r1-button'));
    await waitFor(() => expect(screen.getByTestId('leaf-rule:r1')).toBeInTheDocument());

    rerenderWith({ groups: makeGroups() });

    // `_setStoreState` clears `leafNodes`, so the rendered content is gone...
    await waitFor(() => expect(screen.queryByTestId('leaf-rule:r1')).not.toBeInTheDocument());
    // ...but it also clears `table`, leaving `expanded` undefined. TanStack is configured with
    // `autoResetExpanded: false`, so it falls back to its retained internal state and the row still
    // presents as open. The group is stuck open and empty.
    expect(screen.getByTestId('toggle-row-0:rule:r1-button')).toHaveAttribute(
      'aria-label',
      'Collapse row'
    );

    // Only a manual collapse + expand re-runs `onCascadeLeafNodeExpanded` and brings the rows back.
    await userEvent.click(screen.getByTestId('toggle-row-0:rule:r1-button'));
    await userEvent.click(screen.getByTestId('toggle-row-0:rule:r1-button'));
    await waitFor(() => expect(screen.getByTestId('leaf-rule:r1')).toBeInTheDocument());
  });

  it('renders nested group levels with subgroup counts', async () => {
    const childNode: EpisodeGroupNode = {
      id: '0:rule:r1/1:value:prod',
      field: 'data.env',
      level: 1,
      key: 'value:prod',
      label: 'prod',
      count: 1,
      episodes: [makeEpisode('ep-nested')],
      children: [],
    };
    const parentNode: EpisodeGroupNode = {
      id: '0:rule:r1',
      field: 'rule',
      level: 0,
      key: 'rule:r1',
      label: 'Alpha Rule',
      ruleId: 'r1',
      count: 1,
      episodes: [],
      children: [childNode],
    };

    const { renderLeafTable } = renderView({
      groups: [parentNode],
      groupBy: ['rule', 'data.env'],
      totalAlertsCount: 1,
    });

    await waitFor(() => expect(screen.getByText('Alpha Rule')).toBeInTheDocument());
    expect(screen.getByTestId('episodesGroupSubgroupCount-0')).toHaveTextContent('Groups:1');
    expect(screen.getByTestId('episodesGroupAlertCount-0')).toHaveTextContent('Alerts:1');
    expect(screen.queryByText('prod')).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('toggle-row-0:rule:r1-button'));
    await waitFor(() => expect(screen.getByText('prod')).toBeInTheDocument());
    expect(renderLeafTable).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('toggle-row-0:rule:r1/1:value:prod-button'));
    await waitFor(() => expect(renderLeafTable).toHaveBeenCalledTimes(1));
    expect(renderLeafTable).toHaveBeenCalledWith([makeEpisode('ep-nested')], childNode);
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

  /**
   * `allowMultipleRowToggle` is only consulted for root rows, so sibling subgroups still collapse
   * each other. Three-level grouping means most of our rows are non-root.
   */
  it('cannot keep two sibling subgroups open, even with allowMultipleRowToggle', async () => {
    const makeChild = (key: string, label: string): EpisodeGroupNode => ({
      id: `0:rule:r1/1:value:${key}`,
      field: 'data.env',
      level: 1,
      key: `value:${key}`,
      label,
      count: 1,
      episodes: [makeEpisode(`ep-${key}`)],
      children: [],
    });
    const parent: EpisodeGroupNode = {
      id: '0:rule:r1',
      field: 'rule',
      level: 0,
      key: 'rule:r1',
      label: 'Alpha Rule',
      ruleId: 'r1',
      count: 2,
      episodes: [],
      children: [makeChild('prod', 'prod'), makeChild('staging', 'staging')],
    };

    renderView({ groups: [parent], groupBy: ['rule', 'data.env'], totalAlertsCount: 2 });

    await waitFor(() => expect(screen.getByText('Alpha Rule')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('toggle-row-0:rule:r1-button'));
    await waitFor(() => expect(screen.getByText('prod')).toBeInTheDocument());

    await userEvent.click(screen.getByTestId('toggle-row-0:rule:r1/1:value:prod-button'));
    await waitFor(() => expect(screen.getByTestId('leaf-value:prod')).toBeInTheDocument());

    await userEvent.click(screen.getByTestId('toggle-row-0:rule:r1/1:value:staging-button'));
    await waitFor(() => expect(screen.getByTestId('leaf-value:staging')).toBeInTheDocument());

    expect(screen.queryByTestId('leaf-value:prod')).not.toBeInTheDocument();
  });

  it('renders the empty prompt when there are no groups', () => {
    renderView({ groups: [], totalAlertsCount: 0 });
    expect(screen.getByTestId('episodesCascadeViewEmpty')).toBeInTheDocument();
  });

  it('renders a single Take action menu button with all bulk actions in a context menu', async () => {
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

    const takeActionButton = await screen.findByTestId('episodesGroupTakeActionButton-0:rule:r1');
    expect(takeActionButton).toHaveTextContent('Take action');
    expect(takeActionButton).toHaveAttribute('aria-label', 'Take action for High CPU');
    expect(screen.queryByTestId('episodesGroupAction-0:rule:r1-ACK')).not.toBeInTheDocument();

    await userEvent.click(takeActionButton);

    expect(await screen.findByTestId('episodesGroupAction-0:rule:r1-ACK')).toBeEnabled();
    expect(screen.getByTestId('episodesGroupAction-0:rule:r1-SNOOZE')).toBeEnabled();
    expect(screen.getByTestId('episodesGroupAction-0:rule:r1-RESOLVE')).toBeEnabled();
    expect(screen.getByTestId('episodesGroupAction-0:rule:r1-EDIT_TAGS')).toBeEnabled();
    expect(screen.getByTestId('episodesGroupAction-0:rule:r1-BULK_DISABLED')).toBeDisabled();
    expect(
      screen.queryByTestId('episodesGroupAction-0:rule:r1-SINGLE_ONLY')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('episodesGroupAction-0:rule:r1-INCOMPATIBLE')
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('episodesGroupAction-0:rule:r1-ACK'));
    expect(ack.execute).toHaveBeenCalledWith({
      episodes: groups[0].episodes,
      onSuccess: onActionSuccess,
    });
    expect(screen.queryByTestId('episodesGroupTakeActionMenu')).not.toBeInTheDocument();
  });

  it('collects descendant episodes when running an action from Take action on a parent group', async () => {
    const epProd = makeEpisode('ep-prod');
    const epStaging = makeEpisode('ep-staging');
    const parent: EpisodeGroupNode = {
      id: '0:rule:r1',
      field: 'rule',
      level: 0,
      key: 'rule:r1',
      label: 'Alpha Rule',
      ruleId: 'r1',
      count: 2,
      episodes: [],
      children: [
        {
          id: '0:rule:r1/1:value:prod',
          field: 'data.env',
          level: 1,
          key: 'value:prod',
          label: 'prod',
          count: 1,
          episodes: [epProd],
          children: [],
        },
        {
          id: '0:rule:r1/1:value:staging',
          field: 'data.env',
          level: 1,
          key: 'value:staging',
          label: 'staging',
          count: 1,
          episodes: [epStaging],
          children: [],
        },
      ],
    };

    const ack: EpisodeAction = {
      id: 'ACK',
      order: 10,
      displayName: 'Acknowledge',
      iconType: 'checkCircle',
      enforcesOwnPrivileges: false,
      isCompatible: () => true,
      execute: jest.fn().mockResolvedValue(undefined),
    };
    const onActionSuccess = jest.fn();

    renderView({
      groups: [parent],
      groupBy: ['rule', 'data.env'],
      totalAlertsCount: 2,
      actions: [ack],
      onActionSuccess,
    });

    await userEvent.click(await screen.findByTestId('episodesGroupTakeActionButton-0:rule:r1'));
    await userEvent.click(await screen.findByTestId('episodesGroupAction-0:rule:r1-ACK'));
    expect(ack.execute).toHaveBeenCalledWith({
      episodes: [epProd, epStaging],
      onSuccess: onActionSuccess,
    });
  });
});

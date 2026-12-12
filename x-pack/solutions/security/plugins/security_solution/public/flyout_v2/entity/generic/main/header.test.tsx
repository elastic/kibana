/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { EntityEcs } from '@kbn/securitysolution-ecs/src/entity';
import { TestProviders } from '../../../../common/mock';
import type { GenericEntityRecord } from '../../../../asset_inventory/types/generic_entity_record';
import { FlyoutTitle } from '../../../shared/components/flyout_title';
import { ExpandableBadgeGroup } from './components/expandable_badge_group';
import { HeaderDataCards } from './header_data_cards';
import { GenericEntityFlyoutHeader } from './header';

jest.mock('../../../shared/components/flyout_title', () => ({
  FlyoutTitle: jest.fn(({ title }: { title: string }) => (
    <div data-test-subj="mockFlyoutTitle">{title}</div>
  )),
}));
jest.mock('./header_data_cards', () => ({
  HeaderDataCards: jest.fn(() => <div data-test-subj="mockHeaderDataCards" />),
}));
jest.mock('./components/expandable_badge_group', () => ({
  ExpandableBadgeGroup: jest.fn(() => <div data-test-subj="mockExpandableBadgeGroup" />),
}));
jest.mock('../../../../common/components/formatted_date', () => ({
  PreferenceFormattedDate: ({ value }: { value: Date }) => (
    <div data-test-subj="mockFormattedDate">{value.toISOString()}</div>
  ),
}));

const entity = {
  id: 'entity-1',
  name: 'my-entity',
  type: 'container',
  sub_type: 'pod',
} as EntityEcs;

const buildSource = (overrides: Partial<GenericEntityRecord> = {}) =>
  ({ entity, ...overrides }) as GenericEntityRecord;

const renderHeader = (
  source: GenericEntityRecord = buildSource(),
  entityOverrides: Partial<EntityEcs> = {}
) =>
  render(
    <TestProviders>
      <GenericEntityFlyoutHeader
        entity={{ ...entity, ...entityOverrides } as EntityEcs}
        source={source}
        flyoutHeaderProps={{ className: 'customHeaderClass' }}
      />
    </TestProviders>
  );

const lastFlyoutTitleProps = () => {
  const { calls } = jest.mocked(FlyoutTitle).mock;
  return calls[calls.length - 1][0];
};

describe('<GenericEntityFlyoutHeader />', () => {
  beforeEach(() => jest.clearAllMocks());

  it('renders the entity name as the title and forwards the header props', () => {
    renderHeader();

    expect(screen.getByTestId('generic-panel-header')).toHaveClass('customHeaderClass');
    expect(screen.getByTestId('mockFlyoutTitle')).toHaveTextContent('my-entity');
  });

  it('passes the entity id, type and sub type to the data cards', () => {
    renderHeader();

    expect(jest.mocked(HeaderDataCards).mock.calls[0][0]).toEqual({
      id: 'entity-1',
      type: 'container',
      subType: 'pod',
    });
  });

  it.each([
    ['container', 'container'],
    ['host', 'storage'],
    ['user', 'user'],
    ['service', 'vectorTriangle'],
    ['unknown-type', 'globe'],
  ])('uses the icon matching the "%s" entity type', (type, expectedIcon) => {
    renderHeader(buildSource(), { type: type as EntityEcs['type'] });

    expect(lastFlyoutTitleProps().iconType).toBe(expectedIcon);
  });

  it('renders the timestamp when it is a Date', () => {
    renderHeader(buildSource({ '@timestamp': new Date('2024-01-01T00:00:00.000Z') }));

    expect(screen.getByTestId('mockFormattedDate')).toHaveTextContent('2024-01-01T00:00:00.000Z');
  });

  it('does not render the timestamp when it is not a Date', () => {
    renderHeader(buildSource({ '@timestamp': '2024-01-01T00:00:00.000Z' as unknown as Date }));

    expect(screen.queryByTestId('mockFormattedDate')).not.toBeInTheDocument();
  });

  it('does not render badges when the entity has neither tags nor labels', () => {
    renderHeader();

    expect(screen.queryByTestId('mockExpandableBadgeGroup')).not.toBeInTheDocument();
  });

  it('renders tags and labels as hollow badges', () => {
    renderHeader(buildSource({ tags: ['tag-1', 'tag-2'], labels: { env: 'prod' } }));

    expect(screen.getByTestId('mockExpandableBadgeGroup')).toBeInTheDocument();
    const { badges, initialBadgeLimit, maxHeight } =
      jest.mocked(ExpandableBadgeGroup).mock.calls[0][0];
    expect(initialBadgeLimit).toBe(3);
    expect(maxHeight).toBe(200);
    expect(badges).toHaveLength(3);
    expect(badges[0]).toEqual({ color: 'hollow', children: 'tag-1' });
    expect(badges[1]).toEqual({ color: 'hollow', children: 'tag-2' });
    expect(badges[2].color).toBe('hollow');

    render(<>{badges[2].children}</>);
    expect(screen.getByText('env')).toBeInTheDocument();
    expect(screen.getByText('prod')).toBeInTheDocument();
  });

  it('renders badges when only tags are present', () => {
    renderHeader(buildSource({ tags: ['tag-1'] }));

    expect(jest.mocked(ExpandableBadgeGroup).mock.calls[0][0].badges).toEqual([
      { color: 'hollow', children: 'tag-1' },
    ]);
  });

  it('renders badges when only labels are present', () => {
    renderHeader(buildSource({ labels: { env: 'prod' } }));

    expect(jest.mocked(ExpandableBadgeGroup).mock.calls[0][0].badges).toHaveLength(1);
  });
});

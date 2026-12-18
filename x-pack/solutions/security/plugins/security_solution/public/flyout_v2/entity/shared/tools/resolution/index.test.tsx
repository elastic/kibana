/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { EntityType } from '@kbn/entity-store/public';
import { Resolution } from '.';

jest.mock('../../../../shared/components/tools_flyout_header', () => ({
  ToolsFlyoutHeader: ({
    title,
    label,
    iconType,
    onTitleClick,
  }: {
    title: string;
    label?: string;
    iconType?: string;
    onTitleClick?: () => void;
  }) => (
    <button
      type="button"
      data-test-subj="mockToolsFlyoutHeader"
      data-title={title}
      data-label={label}
      data-icon-type={iconType}
      onClick={onTitleClick}
    />
  ),
}));

jest.mock(
  '../../../../../entity_analytics/components/entity_resolution/resolution_group_tab',
  () => ({
    ResolutionGroupTab: ({
      entityId,
      entityType,
      scopeId,
      mode,
      onShowEntity,
    }: {
      entityId: string;
      entityType: string;
      scopeId: string;
      mode?: string;
      onShowEntity?: (params: {
        engineType: string | undefined;
        entityId: string;
        entityName: string | undefined;
      }) => void;
    }) => (
      <button
        type="button"
        data-test-subj="mockResolutionGroupTab"
        data-entity-id={entityId}
        data-entity-type={entityType}
        data-scope-id={scopeId}
        data-mode={mode ?? ''}
        onClick={() =>
          onShowEntity?.({ engineType: 'host', entityId: 'related-id', entityName: 'related' })
        }
      />
    ),
  })
);

const defaultProps = {
  entityId: 'host:entity-1',
  entityType: 'host' as EntityType,
  entityName: 'my-host',
  scopeId: 'scope-1',
};

describe('Resolution', () => {
  it('renders the header for the originating entity', () => {
    render(<Resolution {...defaultProps} />);

    const header = screen.getByTestId('mockToolsFlyoutHeader');
    expect(header).toHaveAttribute('data-title', 'Entity resolution');
    expect(header).toHaveAttribute('data-label', 'my-host');
    expect(header).toHaveAttribute('data-icon-type', 'storage');
  });

  it('passes the entity, scope and view mode to the resolution group', () => {
    render(<Resolution {...defaultProps} mode="resolved" />);

    const tab = screen.getByTestId('mockResolutionGroupTab');
    expect(tab).toHaveAttribute('data-entity-id', 'host:entity-1');
    expect(tab).toHaveAttribute('data-entity-type', 'host');
    expect(tab).toHaveAttribute('data-scope-id', 'scope-1');
    expect(tab).toHaveAttribute('data-mode', 'resolved');
  });

  it('reopens the originating entity when the header title is clicked', () => {
    const onShowEntity = jest.fn();
    render(<Resolution {...defaultProps} onShowEntity={onShowEntity} />);

    fireEvent.click(screen.getByTestId('mockToolsFlyoutHeader'));

    expect(onShowEntity).toHaveBeenCalledTimes(1);
  });

  it('opens a related entity through onShowRelatedEntity', () => {
    const onShowEntity = jest.fn();
    const onShowRelatedEntity = jest.fn();
    render(
      <Resolution
        {...defaultProps}
        onShowEntity={onShowEntity}
        onShowRelatedEntity={onShowRelatedEntity}
      />
    );

    fireEvent.click(screen.getByTestId('mockResolutionGroupTab'));

    expect(onShowRelatedEntity).toHaveBeenCalledWith({
      engineType: 'host',
      entityId: 'related-id',
      entityName: 'related',
    });
    expect(onShowEntity).not.toHaveBeenCalled();
  });
});

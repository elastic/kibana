/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { shallowWithIntl, mountWithIntl } from '@kbn/test-jest-helpers';
import { PipelinesTable } from './pipelines_table';
import { EuiLink } from '@elastic/eui';
import moment from 'moment';

describe('PipelinesTable component', () => {
  let props;
  let clonePipeline;
  let onDeleteSelectedPipelines;
  let onSelectionChange;
  let openPipeline;

  beforeEach(() => {
    clonePipeline = jest.fn();
    onDeleteSelectedPipelines = jest.fn();
    onSelectionChange = jest.fn();
    openPipeline = jest.fn();

    props = {
      clonePipeline,
      isReadOnly: false,
      isSelectable: true,
      message: null,
      onDeleteSelectedPipelines,
      onSelectionChange,
      openPipeline,
      pipelines: [{ id: 'testPipeline' }],
      selection: [],
    };
  });

  it('renders component as expected', () => {
    const wrapper = shallowWithIntl(<PipelinesTable.WrappedComponent {...props} />);
    expect(wrapper).toMatchSnapshot();
  });

  it('calls clone when cloned button clicked', () => {
    props.pipelines = [{ id: 'testPipeline', isCentrallyManaged: true }];
    const wrapper = mountWithIntl(<PipelinesTable.WrappedComponent {...props} />);
    wrapper.find('[iconType="copy"]').first().simulate('click');
    expect(clonePipeline).toHaveBeenCalled();
  });

  it('calls delete prompt on delete click', () => {
    props.selection = [{ id: 'testPipeline' }];
    const wrapper = mountWithIntl(<PipelinesTable.WrappedComponent {...props} />);
    wrapper.find('button[data-test-subj="btnDeletePipeline"]').simulate('click');
    expect(onDeleteSelectedPipelines).toHaveBeenCalled();
  });

  it('calls openPipeline on id click', () => {
    props.pipelines = [{ id: 'testPipeline', isCentrallyManaged: true }];
    const wrapper = mountWithIntl(<PipelinesTable.WrappedComponent {...props} />);
    wrapper.find(EuiLink).find('button').simulate('click');
    expect(openPipeline).toHaveBeenCalledWith('testPipeline');
  });

  describe('sorting by last modified', () => {
    const getRowIds = (wrapper) =>
      wrapper.find('tbody tr').map((row) => row.find('td').at(1).text());

    const clickLastModifiedHeader = (wrapper) =>
      wrapper
        .find('th button')
        .filterWhere((button) => button.text().startsWith('Last modified'))
        .simulate('click');

    beforeEach(() => {
      props.pipelines = [
        { id: 'unmanaged', isCentrallyManaged: false },
        {
          id: 'older',
          isCentrallyManaged: true,
          lastModified: moment('2020-01-01T00:00:00Z'),
          lastModifiedHumanized: 'Older',
        },
        {
          id: 'newer',
          isCentrallyManaged: true,
          lastModified: moment('2024-01-01T00:00:00Z'),
          lastModifiedHumanized: 'Newer',
        },
      ];
    });

    it('sorts pipelines without lastModified last when ascending', () => {
      const wrapper = mountWithIntl(<PipelinesTable.WrappedComponent {...props} />);
      clickLastModifiedHeader(wrapper);
      const ids = getRowIds(wrapper);
      expect(ids[0]).toContain('older');
      expect(ids[1]).toContain('newer');
      expect(ids[2]).toContain('unmanaged');
    });

    it('sorts pipelines without lastModified last when descending', () => {
      const wrapper = mountWithIntl(<PipelinesTable.WrappedComponent {...props} />);
      clickLastModifiedHeader(wrapper);
      clickLastModifiedHeader(wrapper);
      const ids = getRowIds(wrapper);
      expect(ids[0]).toContain('newer');
      expect(ids[1]).toContain('older');
      expect(ids[2]).toContain('unmanaged');
    });
  });
});

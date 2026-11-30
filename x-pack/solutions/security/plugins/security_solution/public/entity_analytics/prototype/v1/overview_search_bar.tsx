/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { SiemSearchBar } from '../../../common/components/search_bar';
import { useSpaceId } from '../../../common/hooks/use_space_id';
import { InputsModelId } from '../../../common/store/inputs/constants';
import { useEntityStoreDataView } from '../../components/home/use_entity_store_data_view';

/**
 * v.1 Overview: the top bar of v.1 All entities, a KQL query next to the standard Kibana date
 * picker. Both read and set the Security query and time range, so the two pages stay in step.
 */
export const OverviewSearchBarV1: React.FC = () => {
  const spaceId = useSpaceId();
  const { dataView } = useEntityStoreDataView(spaceId);
  return <SiemSearchBar dataView={dataView} id={InputsModelId.global} displayStyle="inPage" />;
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React from 'react';

import { useKibana } from '../../../../../../shared_imports';
import { SearchableSnapshotField } from '../shared_fields';
import { Phase } from '../phase';
import { NoFrozenNodesNotice } from './no_frozen_nodes_notice';

export const FrozenPhase: FunctionComponent = () => {
  const {
    services: { cloud },
  } = useKibana();

  return (
    <Phase
      phase="frozen"
      topLevelSettings={
        <>
          {/*
           * On Cloud, autoscaling provisions the frozen tier when it is needed, so the notice is
           * not shown, like the other data tier notices.
           */}
          {!cloud?.isCloudEnabled && <NoFrozenNodesNotice />}
          <SearchableSnapshotField phase="frozen" canBeDisabled={false} />
        </>
      }
    />
  );
};

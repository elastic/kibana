/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { getEntityAlias, SET_UNMAPPED_NULLIFY } from '../../home/entities_grid/queries/esql';
import { firstString } from '../utils';
import { esqlRecords } from './esql';

const MAX_HOSTS = 200;
const NO_HOSTS: ReadonlySet<string> = new Set();

/**
 * Which of these machines Entity Store has, by host ID, in one read. A machine in the store can open its flyout. With
 * no store, or while the read runs, the set is empty and the machine stays text.
 */
export const useStoreHosts = (hostIds: readonly string[], storeInstalled: boolean) => {
  const { data } = useKibana().services;
  const space = useSpaceId();
  const ids = useMemo(() => [...new Set(hostIds)].sort().slice(0, MAX_HOSTS), [hostIds]);
  const query = useQuery({
    queryKey: ['aiSecurityStoreHosts', space, ids],
    enabled: storeInstalled && !!space && ids.length > 0,
    queryFn: async ({ signal }): Promise<ReadonlySet<string>> => {
      const rows = await esqlRecords(
        data.search,
        [
          SET_UNMAPPED_NULLIFY,
          `FROM ${getEntityAlias(space ?? 'default')}`,
          `| WHERE entity.EngineMetadata.Type == "host" AND host.id IN (${ids
            .map((id) => `"${id.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
            .join(', ')})`,
          '| STATS found = COUNT(*) BY host.id',
          `| LIMIT ${MAX_HOSTS}`,
        ].join('\n'),
        'store_hosts',
        signal
      );
      return new Set(rows.flatMap((row) => firstString(row['host.id']) ?? []));
    },
  });
  return query.data ?? NO_HOSTS;
};

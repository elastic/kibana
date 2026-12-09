/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import { NIGHTSHIFT_TEAM_QUERY_PARAM } from '../../common/url_params';

/** The Team filter lives in the URL (`?team=<slug>`, repeated), like Automations. */
export const useTeamSelection = () => {
  const history = useHistory();
  const { search } = useLocation();
  const teams = useMemo(
    () => new URLSearchParams(search).getAll(NIGHTSHIFT_TEAM_QUERY_PARAM).filter(Boolean),
    [search]
  );
  const setTeams = useCallback(
    (next: string[]) => {
      const params = new URLSearchParams(history.location.search);
      params.delete(NIGHTSHIFT_TEAM_QUERY_PARAM);
      next.forEach((team) => params.append(NIGHTSHIFT_TEAM_QUERY_PARAM, team));
      params.delete('page');
      history.push({ ...history.location, search: params.toString() });
    },
    [history]
  );
  return { teams, setTeams };
};

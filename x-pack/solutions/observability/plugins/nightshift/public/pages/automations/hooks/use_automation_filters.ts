/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import type { Automation } from '../../../data/automations/use_automations';
import { TRIGGER_LABEL_ORDER } from '../utils/trigger_display';
import {
  countFilterValues,
  EMPTY_FILTERS,
  hasActiveFilters,
  hasFilterSelections,
  matchesFilters,
  STATUS_ORDER,
  type AutomationFacets,
  type AutomationFilters,
} from '../utils/filter_automations';

export const useAutomationFilters = (
  automations: Automation[],
  getFacets: (automation: Automation) => AutomationFacets
) => {
  const [filters, setFilters] = useState<AutomationFilters>(EMPTY_FILTERS);
  // The team filter lives in the URL (`?team=<slug>`, repeated), like Investigations.
  const history = useHistory();
  const { search } = useLocation();
  const teams = useMemo(() => new URLSearchParams(search).getAll('team').filter(Boolean), [search]);
  const setTeams = useCallback(
    (next: string[]) => {
      const params = new URLSearchParams(history.location.search);
      const before = params.toString();
      params.delete('team');
      next.forEach((team) => params.append('team', team));
      if (params.toString() !== before) {
        history.push({ search: params.toString() });
      }
    },
    [history]
  );
  const facets = automations.map(getFacets);
  const options = {
    statuses: countFilterValues(
      facets.map(({ statuses }) => statuses),
      STATUS_ORDER
    ),
    tags: countFilterValues(facets.map(({ tags }) => tags)),
    authors: countFilterValues(facets.map(({ author }) => [author])),
    triggers: countFilterValues(
      facets.map(({ triggers }) => triggers),
      TRIGGER_LABEL_ORDER
    ),
    // Team slugs, not labels: the team filter names them from the ownership records.
    teams: countFilterValues(facets.map((facet) => facet.teams)),
    noTeam: facets.filter((facet) => facet.teams.length === 0).length,
  };
  const available = (selected: string[], candidates: Array<{ label: string }>) =>
    selected.filter((value) => candidates.some(({ label }) => label === value));
  const activeFilters: AutomationFilters = {
    search: filters.search,
    statuses: available(filters.statuses, options.statuses),
    tags: available(filters.tags, options.tags),
    teams,
    authors: available(filters.authors, options.authors),
    triggers: available(filters.triggers, options.triggers),
  };

  return {
    filters: activeFilters,
    setFilter: <K extends keyof AutomationFilters>(key: K, value: AutomationFilters[K]) => {
      if (key === 'teams') setTeams(value as string[]);
      else setFilters((current) => ({ ...current, [key]: value }));
    },
    showOnlyStatus: (status: string) => {
      setTeams([]);
      setFilters({ ...EMPTY_FILTERS, statuses: [status] });
    },
    clearFilterSelections: () => {
      setTeams([]);
      setFilters((current) => ({ ...EMPTY_FILTERS, search: current.search }));
    },
    clearSearchAndFilters: () => {
      setTeams([]);
      setFilters(EMPTY_FILTERS);
    },
    hasFilterSelections: hasFilterSelections(activeFilters),
    hasActiveFilters: hasActiveFilters(activeFilters),
    visibleAutomations: automations.filter((automation, index) =>
      matchesFilters(automation, facets[index], activeFilters)
    ),
    options,
  };
};

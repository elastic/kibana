/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import { EuiFlexGroup, EuiFlexItem, useEuiTheme } from '@elastic/eui';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import type { Severity } from '@kbn/nightshift-investigations-plugin/common';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import {
  NO_INVESTIGATIONS_EMPTY_TITLE,
  NO_INVESTIGATIONS_FILTERED_EMPTY_TITLE,
} from '../../../common/messages';
import type {
  InvestigationSectionId,
  InvestigationSectionState,
} from '../../../data/investigations/use_investigation_sections';
import { useKibana } from '../../../hooks/use_kibana';
import {
  getInvestigationSectionAnchorId,
  InvestigationSection,
  isInvestigationSectionVisible,
  STICKY_HEADER_HEIGHT_VAR,
} from './investigation_section';
import { InvestigationsEmptyPrompt } from './investigations_empty_prompt';
import { scrollSectionIntoView } from './scroll_section_into_view';

/** Per space: the base path carries the space prefix (`/s/<space id>`). */
const getCollapsedSectionsStorageKey = (basePath: string): string =>
  `nightshift.investigations.collapsedSections:${basePath || 'default'}`;

/** How long a section the user was sent to keeps its highlighted border. */
const SECTION_HIGHLIGHT_MS = 700;

export interface InvestigationListHandle {
  /** Scrolls to a tier's section, reporting `false` when the list is not rendering one. */
  scrollToSeverity: (severity: Severity) => boolean;
}

export interface InvestigationListProps {
  sections: InvestigationSectionState[];
  selectedInvestigationId?: string;
  /** Finished investigations the user started and has not viewed yet; their cards are marked new. */
  newInvestigationIds?: ReadonlySet<string>;
  onInvestigationClick?: (investigation: InvestigationSummary) => void;
  /** Opens the start-investigation modal from the empty prompt. */
  onStartInvestigation?: () => void;
  /** Opens the automations page from the empty prompt. */
  onCreateAutomation?: () => void;
  /** True when a search/filter is active; uses the filtered empty copy instead of the first-run prompt. */
  hasActiveSearch?: boolean;
}

export const InvestigationList = forwardRef<InvestigationListHandle, InvestigationListProps>(
  function InvestigationList(
    {
      sections,
      selectedInvestigationId,
      newInvestigationIds,
      onInvestigationClick,
      onStartInvestigation,
      onCreateAutomation,
      hasActiveSearch = false,
    },
    ref
  ): React.ReactElement {
    const { euiTheme } = useEuiTheme();
    const visibleSections = sections.filter(isInvestigationSectionVisible);
    const { http } = useKibana().services;
    // Sections are open by default, so only the ones the user closed are stored.
    const [collapsedSections = [], setCollapsedSections] = useLocalStorage<
      InvestigationSectionId[]
    >(getCollapsedSectionsStorageKey(http.basePath.get()), []);

    // Closed is opt-in, including for returning users with existing severity preferences.
    const [closedExpanded = false, setClosedExpanded] = useLocalStorage<boolean>(
      `nightshift.investigations.closedExpanded:${http.basePath.get() || 'default'}`,
      false
    );

    // EUI's accordion can hold on to an older `onToggle`, and the setter's updater form would then
    // read an older list, so the next list is built from the latest one instead.
    const collapsedSectionsRef = useRef(collapsedSections);
    collapsedSectionsRef.current = collapsedSections;

    const [highlightedSection, setHighlightedSection] = useState<Severity | null>(null);

    // The scroll in progress, so a new jump replaces it and leaving the page ends it.
    const cancelScrollRef = useRef<(() => void) | null>(null);
    useEffect(() => () => cancelScrollRef.current?.(), []);

    useEffect(() => {
      if (highlightedSection == null) {
        return;
      }
      const timeoutId = window.setTimeout(() => setHighlightedSection(null), SECTION_HIGHLIGHT_MS);
      return () => window.clearTimeout(timeoutId);
    }, [highlightedSection]);

    const setSectionOpen = useCallback(
      (id: InvestigationSectionId, isOpen: boolean) => {
        if (id === 'closed') {
          setClosedExpanded(isOpen);
          return;
        }
        const others = collapsedSectionsRef.current.filter((collapsedId) => collapsedId !== id);
        const next = isOpen ? others : [...others, id];
        collapsedSectionsRef.current = next;
        setCollapsedSections(next);
      },
      [setCollapsedSections, setClosedExpanded]
    );

    useImperativeHandle(ref, () => ({
      scrollToSeverity: (severity: Severity) => {
        const section = document.getElementById(getInvestigationSectionAnchorId(severity));
        if (section == null) {
          return false;
        }
        // The page's header bar is sticky inside the scroll area, so it would cover the section's
        // top; it only publishes its size by being measured.
        const stickyHeader = document.querySelector<HTMLElement>(
          `[data-test-subj="${APP_HEADER_TEST_SUBJECTS.root}"]`
        );
        section.style.setProperty(
          STICKY_HEADER_HEIGHT_VAR,
          `${stickyHeader?.getBoundingClientRect().height ?? 0}px`
        );
        // A tile or deep link that lands on a closed section has to show what it points at. It opens
        // as the scroll starts and the scroll follows it, then the section highlights on arrival.
        setSectionOpen(severity, true);
        cancelScrollRef.current?.();
        cancelScrollRef.current = scrollSectionIntoView(
          section,
          parseFloat(String(euiTheme.animation.normal)),
          () => setHighlightedSection(severity)
        );
        // Scrolling alone leaves keyboard and screen reader users where they were, so move focus
        // to the section too. `preventScroll` keeps the scroll above from being cut short.
        section.focus({ preventScroll: true });
        return true;
      },
    }));

    if (visibleSections.length === 0) {
      const emptyTitle = hasActiveSearch
        ? NO_INVESTIGATIONS_FILTERED_EMPTY_TITLE
        : NO_INVESTIGATIONS_EMPTY_TITLE;

      return (
        <InvestigationsEmptyPrompt
          title={emptyTitle}
          onStartInvestigation={onStartInvestigation}
          onCreateAutomation={onCreateAutomation}
          ebtElement={NIGHTSHIFT_EBT_ELEMENTS.INVESTIGATIONS_LIST}
        />
      );
    }

    return (
      <EuiFlexGroup direction="column" gutterSize="l" responsive={false}>
        {visibleSections.map((section) => (
          <EuiFlexItem key={section.id} grow={false}>
            <InvestigationSection
              id={section.id}
              investigations={section.investigations}
              total={section.total}
              hasMore={section.hasMore}
              isInitialLoading={section.isInitialLoading}
              isLoadingMore={section.isFetchingNextPage}
              error={section.error}
              onShowMore={section.fetchNextPage}
              onRetry={section.refetch}
              selectedInvestigationId={selectedInvestigationId}
              newInvestigationIds={newInvestigationIds}
              onInvestigationClick={onInvestigationClick}
              isOpen={
                section.id === 'closed' ? closedExpanded : !collapsedSections.includes(section.id)
              }
              onToggle={(isOpen) => setSectionOpen(section.id, isOpen)}
              isHighlighted={section.id === highlightedSection}
              isLoadingNewFilters={section.isPreviousData}
            />
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    );
  }
);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { CreateSLOInput } from '@kbn/slo-schema';
import type { SloScope, SloTarget, SloTemplateId } from '../../../common/slo_templates';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { CreateSloFlyout } from './create_slo_flyout';
import type { DigitalExperienceSlo } from './slo_items';

export interface CreateSloPrefill {
  serviceName: string;
  isMobile?: boolean;
  templateId?: SloTemplateId;
  scope?: SloScope;
  /** The page of the `page` scope. */
  pageUrl?: string;
  target?: SloTarget;
  /** How many pages the application has, when the view knows; a long list warns. */
  pageCount?: number;
}

interface SloContextValue {
  /** The SLO plugin is there, so SLOs can be shown. */
  available: boolean;
  canReadSlos: boolean;
  canWriteSlos: boolean;
  openCreateSlo: (prefill: CreateSloPrefill) => void;
  openSloDetails: (slo: DigitalExperienceSlo) => void;
  /** Counts up whenever an SLO is created, so that the lists of them load again. */
  slosRevision: number;
  /** How many pages of an application a view has seen, at least; a grouped SLO warns on many. */
  pageCounts: Readonly<Record<string, number>>;
  reportPageCount: (serviceName: string, count: number) => void;
}

const DEFAULT_CONTEXT: SloContextValue = {
  available: false,
  canReadSlos: false,
  canWriteSlos: false,
  openCreateSlo: () => {},
  openSloDetails: () => {},
  slosRevision: 0,
  pageCounts: {},
  reportPageCount: () => {},
};

const SloContext = createContext<SloContextValue>(DEFAULT_CONTEXT);

/**
 * Holds whether SLOs are available to the user, and the Create SLO flyout and the SLO details flyout
 * that any Digital Experience view can open. Without the SLO plugin, or its privileges, nothing
 * about SLOs shows.
 */
export function SloProvider({ children }: { children: ReactNode }) {
  const { slo: sloPlugin, application } = useKibanaServices();
  const available = sloPlugin !== undefined;
  const canReadSlos = available && Boolean(application.capabilities.slo?.read);
  const canWriteSlos = available && Boolean(application.capabilities.slo?.write);
  const [prefill, setPrefill] = useState<CreateSloPrefill | null>(null);
  const [selected, setSelected] = useState<DigitalExperienceSlo | null>(null);
  // The SLO of a template, handed on to the SLO plugin's own editor to be changed before it is saved.
  const [editorValues, setEditorValues] = useState<CreateSLOInput | null>(null);
  const [slosRevision, setSlosRevision] = useState(0);
  const [pageCounts, setPageCounts] = useState<Record<string, number>>({});

  const openCreateSlo = useCallback((nextPrefill: CreateSloPrefill) => setPrefill(nextPrefill), []);
  const openSloDetails = useCallback((slo: DigitalExperienceSlo) => setSelected(slo), []);
  const reportPageCount = useCallback((serviceName: string, count: number) => {
    setPageCounts((current) =>
      current[serviceName] === count ? current : { ...current, [serviceName]: count }
    );
  }, []);
  const handleCreated = useCallback(() => {
    setSlosRevision((current) => current + 1);
    setPrefill(null);
  }, []);
  const handleEditInEditor = useCallback((slo: CreateSLOInput) => {
    setPrefill(null);
    setEditorValues(slo);
  }, []);
  // The editor says when it closes, not whether the SLO was saved: load the SLOs again either way.
  const handleEditorClosed = useCallback(() => {
    setEditorValues(null);
    setSlosRevision((current) => current + 1);
  }, []);

  const value = useMemo<SloContextValue>(
    () => ({
      available,
      canReadSlos,
      canWriteSlos,
      openCreateSlo,
      openSloDetails,
      slosRevision,
      pageCounts,
      reportPageCount,
    }),
    [
      available,
      canReadSlos,
      canWriteSlos,
      openCreateSlo,
      openSloDetails,
      slosRevision,
      pageCounts,
      reportPageCount,
    ]
  );

  return (
    <SloContext.Provider value={value}>
      {children}
      {prefill && (
        <CreateSloFlyout
          prefill={prefill}
          onClose={() => setPrefill(null)}
          onCreated={handleCreated}
          onEditInSloEditor={sloPlugin ? handleEditInEditor : undefined}
        />
      )}
      {editorValues && sloPlugin && (
        <sloPlugin.getCreateSLOFormFlyout
          initialValues={editorValues}
          onClose={handleEditorClosed}
        />
      )}
      {selected && sloPlugin && (
        <sloPlugin.getSLODetailsFlyout
          key={`${selected.id}-${selected.instanceId}`}
          sloId={selected.id}
          sloInstanceId={selected.instanceId}
          onClose={() => setSelected(null)}
          size="m"
          hideFooter
        />
      )}
    </SloContext.Provider>
  );
}

export const useSlos = (): SloContextValue => useContext(SloContext);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Locator, ScoutPage } from '@kbn/scout';
import { getWaterfallItem } from './waterfall';

/** How long the flyout's latency map gets to load and draw its cells. */
const MAP_READY_TIMEOUT_MS = 15_000;

export interface TracesFlyout {
  readonly overviewTab: Locator;

  readonly about: {
    readonly section: Locator;
    readonly serviceNameLink: Locator;
    readonly transactionNameLink: Locator;
    readonly dependencyNameLink: Locator;
  };

  readonly similarSpans: {
    readonly section: Locator;
    readonly durationDistributionChart: Locator;
    readonly openInDiscoverButton: Locator;
  };

  readonly traceSummary: {
    readonly section: Locator;
    readonly waterfallClickArea: Locator;
    readonly fullScreenButton: Locator;
    readonly openInDiscoverButton: Locator;
    readonly tourOkButton: Locator;
    getServiceBadge(name: string): Locator;
    clickWaterfallPreview(): Promise<void>;
  };

  readonly errors: {
    readonly section: Locator;
    readonly openInDiscoverButton: Locator;
  };

  readonly logs: {
    readonly section: Locator;
    readonly openInDiscoverButton: Locator;
    readonly totalDocuments: Locator;
  };

  readonly spanLinks: {
    readonly section: Locator;
    readonly openInDiscoverButton: Locator;
  };

  readonly serviceFlyout: {
    readonly container: Locator;
    readonly backButton: Locator;
    chart(id: 'latency' | 'throughput' | 'failedTransactionRate'): Locator;
    readonly transactionTypeSelect: Locator;
    readonly transactionsSection: Locator;
    readonly latencyMapToggle: Locator;
    readonly keyMetricsToggle: Locator;
    readonly latencyMap: Locator;
    readonly latencyMapSelectionBar: Locator;
    /** Waits until the flyout's map has drawn its cells and takes pointer input. */
    waitForLatencyMapReady(): Promise<void>;
    /** Draws a selection on the flyout's map, between two fractions of its plot area. */
    dragLatencyMapSelection(
      from: { x: number; y: number },
      to: { x: number; y: number }
    ): Promise<void>;
  };

  readonly waterfallFlyout: {
    readonly container: Locator;
    readonly backButton: Locator;
    getWaterfallItem(name: string): {
      readonly row: Locator;
      readonly content: Locator;
      readonly errorBadge: Locator;
      readonly serviceBadge: Locator;
    };
    readonly childDocFlyout: {
      readonly aboutSection: Locator;
      readonly logMessage: Locator;
      readonly traceSummarySection: Locator;
      readonly errors: {
        readonly section: Locator;
        readonly openInDiscoverButton: Locator;
      };
      readonly logs: {
        readonly openInDiscoverButton: Locator;
      };
      readonly spanLinks: {
        readonly openInDiscoverButton: Locator;
      };
      readonly similarErrors: {
        readonly section: Locator;
        readonly occurrencesChart: Locator;
        readonly errorCallout: Locator;
      };
      close(): Promise<void>;
    };
  };
}

export function createTracesFlyout(page: ScoutPage): TracesFlyout {
  return {
    overviewTab: page.testSubj.locator('docViewerTab-doc_view_obs_traces_overview'),

    about: {
      section: page.testSubj.locator('UnifiedDocViewerTableGrid'),
      serviceNameLink: page.testSubj.locator('unifiedDocViewerObservabilityTracesServiceNameLink'),
      transactionNameLink: page.testSubj.locator(
        'unifiedDocViewerObservabilityTracesTransactionNameLink'
      ),
      dependencyNameLink: page.testSubj.locator('unifiedDocViewSpanOverviewDependencyNameLink'),
    },

    similarSpans: {
      section: page.testSubj.locator('docViewerSimilarSpansSection'),
      durationDistributionChart: page.testSubj.locator(
        'docViewerSimilarSpansDurationDistributionChart'
      ),
      openInDiscoverButton: page.testSubj.locator('docViewerSimilarSpansOpenInDiscoverButton'),
    },

    traceSummary: {
      section: page.testSubj.locator('unifiedDocViewerTraceSummarySection'),
      waterfallClickArea: page.testSubj.locator(
        'unifiedDocViewerTraceSummaryTraceWaterfallClickArea'
      ),
      fullScreenButton: page.testSubj.locator(
        'unifiedDocViewerObservabilityTracesTraceFullScreenButton'
      ),
      openInDiscoverButton: page.testSubj.locator(
        'unifiedDocViewerObservabilityTracesOpenInDiscoverButton'
      ),
      tourOkButton: page.testSubj.locator('traceWaterfallFullScreenActionTourOkButton'),
      getServiceBadge(name: string) {
        return page.testSubj
          .locator('traceItemRowWrapper')
          .filter({ hasText: name })
          .locator('[data-test-subj="apmBarDetailsServiceNameBadge"]');
      },
      async clickWaterfallPreview() {
        const waterfallClickArea = page.testSubj.locator(
          'unifiedDocViewerTraceSummaryTraceWaterfallClickArea'
        );
        await waterfallClickArea.waitFor({ state: 'visible' });
        await waterfallClickArea.dispatchEvent('click');
      },
    },

    errors: {
      section: page.testSubj.locator('unifiedDocViewerErrorsAccordion'),
      openInDiscoverButton: page.testSubj.locator('docViewerErrorsOpenInDiscoverButton'),
    },

    logs: {
      section: page.testSubj.locator('unifiedDocViewerLogsSection'),
      openInDiscoverButton: page.testSubj.locator('unifiedDocViewerLogsOpenInDiscoverButton'),
      totalDocuments: page.testSubj
        .locator('unifiedDocViewerLogsSection')
        .locator('[data-test-subj="savedSearchTotalDocuments"]')
        .locator('strong'),
    },

    spanLinks: {
      section: page.testSubj.locator('unifiedDocViewerSpanLinksAccordion'),
      openInDiscoverButton: page.testSubj.locator('docViewerSpanLinksOpenInDiscoverButton'),
    },

    serviceFlyout: (() => {
      const container = page.testSubj.locator('serviceFlyout');
      // Scoped to the flyout: the traces chart section shows a map of its own.
      const latencyMap = container.locator('[data-test-subj="serviceFlyoutLatencyMap"]');
      const latencyMapLayer = latencyMap.locator('[data-test-subj="traceLatencyMapLayer"]');
      return {
        container,
        backButton: container.locator('[data-test-subj="euiFlyoutMenuBackButton"]'),
        chart: (id: 'latency' | 'throughput' | 'failedTransactionRate') =>
          page.testSubj.locator(`serviceFlyoutLensChart-${id}`),
        transactionTypeSelect: page.testSubj.locator('serviceFlyoutTransactionTypeSelect'),
        transactionsSection: page.testSubj.locator('serviceFlyoutSection-transactions'),
        latencyMapToggle: container.locator('[data-test-subj="latencyMapLatencyMapToggle"]'),
        keyMetricsToggle: container.locator('[data-test-subj="latencyMapKeyMetricsToggle"]'),
        latencyMap,
        latencyMapSelectionBar: latencyMap.locator(
          '[data-test-subj="traceLatencyMapSelectionBar"]'
        ),
        waitForLatencyMapReady: async () => {
          await latencyMapLayer.waitFor({ state: 'visible', timeout: MAP_READY_TIMEOUT_MS });
          await latencyMap
            .locator('[data-test-subj="traceLatencyMapLoading"]')
            .waitFor({ state: 'hidden' });
        },
        dragLatencyMapSelection: async (from, to) => {
          const box = await latencyMapLayer.boundingBox();
          if (!box) throw new Error('The flyout latency map layer is not visible');
          const at = ({ x, y }: { x: number; y: number }) => ({
            x: box.x + box.width * x,
            y: box.y + box.height * y,
          });
          const start = at(from);
          const end = at(to);
          await page.mouse.move(start.x, start.y);
          await page.mouse.down();
          // In steps, so the map sees the drag grow rather than one jump.
          await page.mouse.move(end.x, end.y, { steps: 10 });
          await page.mouse.up();
        },
      };
    })(),

    waterfallFlyout: (() => {
      const timelineFlyout = page.testSubj.locator('traceWaterfallFlyout');
      const childDocContainer = page.locator('[id^="documentDetailFlyout"]');
      return {
        container: timelineFlyout,
        backButton: timelineFlyout.locator('[data-test-subj="euiFlyoutMenuBackButton"]'),
        getWaterfallItem(name: string) {
          return getWaterfallItem(timelineFlyout, name);
        },
        childDocFlyout: {
          aboutSection: childDocContainer.locator('[data-test-subj="UnifiedDocViewerTableGrid"]'),
          logMessage: childDocContainer.locator(
            '[data-test-subj="unifiedDocViewLogsOverviewMessage"]'
          ),
          traceSummarySection: childDocContainer.locator(
            '[data-test-subj="unifiedDocViewerTraceSummarySection"]'
          ),
          errors: {
            section: childDocContainer.locator(
              '[data-test-subj="unifiedDocViewerErrorsAccordion"]'
            ),
            openInDiscoverButton: childDocContainer.locator(
              '[data-test-subj="docViewerErrorsOpenInDiscoverButton"]'
            ),
          },
          logs: {
            openInDiscoverButton: childDocContainer.locator(
              '[data-test-subj="unifiedDocViewerLogsOpenInDiscoverButton"]'
            ),
          },
          spanLinks: {
            openInDiscoverButton: childDocContainer.locator(
              '[data-test-subj="docViewerSpanLinksOpenInDiscoverButton"]'
            ),
          },
          similarErrors: {
            section: childDocContainer.locator('[data-test-subj="docViewerSimilarErrorsSection"]'),
            occurrencesChart: childDocContainer.locator(
              '[data-test-subj="docViewerSimilarErrorsOccurrencesChart"]'
            ),
            errorCallout: childDocContainer.locator(
              '[data-test-subj="docViewerSimilarErrorsOccurrencesChart"] [data-test-subj="embeddable-lens-failure"]'
            ),
          },
          async close() {
            await page.keyboard.press('Escape');
            await childDocContainer.waitFor({ state: 'detached' });
          },
        },
      };
    })(),
  };
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { PlacementStrategy } from '@kbn/embeddable-plugin/public';
import type { DashboardLayout } from '../dashboard_api/layout_manager';
import { getMockLayout, getMockLayoutWithSections } from '../mocks';
import { runPanelPlacementStrategy } from './place_new_panel_strategies';

describe('new panel placement strategies', () => {
  describe('place at top', () => {
    it('no other panels', () => {
      const newLayout = runPanelPlacementStrategy(PlacementStrategy.placeAtTop, {
        currentLayout: { panels: {}, sections: {}, pinnedPanels: {} },
        newPanel: { uuid: 'newPanel', type: 'panelType', grid: { w: 6, h: 6 } },
      });
      expect(newLayout).toEqual({
        sections: {},
        pinnedPanels: {},
        panels: { newPanel: { type: 'panelType', grid: { x: 0, y: 0, w: 6, h: 6 } } },
      });
    });

    it('push other panels down', () => {
      const panels = getMockLayout().panels;
      const newLayout = runPanelPlacementStrategy(PlacementStrategy.placeAtTop, {
        currentLayout: { panels, sections: {}, pinnedPanels: {} },
        newPanel: { uuid: 'newPanel', type: 'panelType', grid: { w: 6, h: 6 } },
      });
      const expectedPanels = Object.keys(newLayout.panels).reduce((prev, panelId) => {
        if (panelId === 'newPanel') {
          return { ...prev, newPanel: { type: 'panelType', grid: { x: 0, y: 0, w: 6, h: 6 } } };
        }
        const originalgrid = panels[panelId].grid;
        return {
          ...prev,
          [panelId]: {
            ...panels[panelId],
            grid: {
              ...originalgrid,
              y: originalgrid.y + 6, // panel was pushed down by height of new panel
            },
          },
        };
      }, {});
      expect(newLayout.panels).toEqual(expectedPanels);
    });

    it('ignores panels in other sections', () => {
      const mockedLayout = getMockLayoutWithSections();
      const newLayout = runPanelPlacementStrategy(PlacementStrategy.placeAtTop, {
        currentLayout: mockedLayout,
        newPanel: {
          uuid: 'newPanel',
          type: 'panelType',
          grid: { w: 6, h: 6, sectionId: 'section1' },
        },
      });

      const expectedPanels = Object.keys(newLayout.panels).reduce((prev, panelId) => {
        if (panelId === 'newPanel') {
          return {
            ...prev,
            newPanel: {
              type: 'panelType',
              grid: { sectionId: 'section1', x: 0, y: 0, w: 6, h: 6 },
            },
          };
        }
        const originalgrid = mockedLayout.panels[panelId].grid;
        return {
          ...prev,
          [panelId]: {
            ...mockedLayout.panels[panelId],
            grid: {
              ...originalgrid,
              // only panels in the targetted section should get pushed down
              ...(originalgrid.sectionId === 'section1' && {
                y: originalgrid.y + 6,
              }),
            },
          },
        };
      }, {});
      expect(newLayout.panels).toEqual(expectedPanels);
    });

    it('place panel above another panel', () => {
      const panels: DashboardLayout['panels'] = {
        ...getMockLayout().panels,
        '3': {
          grid: { x: 6, y: 6, w: 6, h: 6 }, // below panel 2
          type: 'testPanelType',
        },
      };
      const newLayout = runPanelPlacementStrategy(PlacementStrategy.placeAtTop, {
        currentLayout: { panels, sections: {}, pinnedPanels: {} },
        newPanel: {
          uuid: 'newPanel',
          type: 'panelType',
          grid: { w: 6, h: 6 },
        },
        beside: '3',
      });
      expect(newLayout.panels.newPanel.grid).toEqual({
        x: 6,
        y: 6, // place below panel 2 but above panel 3
        w: 6,
        h: 6,
      });
      // panels 1 and 2 shouldn't move
      expect(newLayout.panels['1'].grid).toEqual(panels['1'].grid);
      expect(newLayout.panels['2'].grid).toEqual(panels['2'].grid);
      // panel 3 should have been pushed down by the height of the new panel
      expect(newLayout.panels['3'].grid).toEqual({
        ...panels['3'].grid,
        y: panels['3'].grid.y + newLayout.panels.newPanel.grid.h,
      });
    });
  });

  describe('Find top left most open space', () => {
    it('no other panels', () => {
      const newLayout = runPanelPlacementStrategy(PlacementStrategy.findTopLeftMostOpenSpace, {
        currentLayout: { panels: {}, sections: {}, pinnedPanels: {} },
        newPanel: { uuid: 'newPanel', type: 'panelType', grid: { w: 6, h: 6 } },
      });
      expect(newLayout).toEqual({
        sections: {},
        pinnedPanels: {},
        panels: { newPanel: { type: 'panelType', grid: { x: 0, y: 0, w: 6, h: 6 } } },
      });
    });

    it('top left most space is available', () => {
      const panels = {
        ...getMockLayout().panels,
        '1': {
          grid: { x: 6, y: 0, w: 6, h: 6 },
          type: 'lens',
        },
      };

      const newLayout = runPanelPlacementStrategy(PlacementStrategy.findTopLeftMostOpenSpace, {
        currentLayout: { panels, sections: {}, pinnedPanels: {} },
        newPanel: { uuid: 'newPanel', type: 'panelType', grid: { w: 6, h: 6 } },
      });
      const expectedPanels = {
        ...panels, // other panels don't move with this strategy
        newPanel: {
          type: 'panelType',
          grid: {
            x: 0, // placed in the first available spot
            y: 0,
            w: 6,
            h: 6,
          },
        },
      };
      expect(newLayout.panels).toEqual(expectedPanels); // other panels don't move with this strategy
    });

    it('panel must be pushed down', () => {
      const panels = {
        ...getMockLayoutWithSections().panels,
        '5': {
          grid: { x: 6, y: 0, w: 42, h: 6 },
          type: 'lens',
        },
      };
      const newLayout = runPanelPlacementStrategy(PlacementStrategy.findTopLeftMostOpenSpace, {
        currentLayout: { panels, sections: {}, pinnedPanels: {} },
        newPanel: { uuid: 'newPanel', type: 'panelType', grid: { w: 6, h: 6 } },
      });
      const expectedPanels = {
        ...panels, // other panels don't move with this strategy
        newPanel: {
          type: 'panelType',
          grid: {
            x: 0,
            y: 6, // panel is pushed down
            w: 6,
            h: 6,
          },
        },
      };
      expect(newLayout.panels).toEqual(expectedPanels); // other panels don't move with this strategy
    });

    it('does not overlap a panel that only blocks the middle rows of an open space', () => {
      const panels = {
        '1': { grid: { x: 0, y: 0, w: 24, h: 2 }, type: 'lens' },
        // blocks rows 2-3 of columns 24-35, while rows 0-1 and 4-5 there are empty
        '2': { grid: { x: 0, y: 2, w: 36, h: 2 }, type: 'lens' },
        '3': { grid: { x: 0, y: 4, w: 24, h: 3 }, type: 'lens' },
      };
      const newLayout = runPanelPlacementStrategy(PlacementStrategy.findTopLeftMostOpenSpace, {
        currentLayout: { panels, sections: {}, pinnedPanels: {} },
        newPanel: { uuid: 'newPanel', type: 'panelType', grid: { w: 12, h: 6 } },
      });
      expect(newLayout.panels.newPanel).toEqual({
        type: 'panelType',
        grid: { x: 36, y: 0, w: 12, h: 6 },
      });
    });

    it('ignores panels in other sections', () => {
      const mockedLayout = getMockLayoutWithSections();
      const panels = {
        ...mockedLayout.panels,
        '1': {
          grid: { x: 0, y: 0, w: 6, h: 100 },
          type: 'lens',
        },
        '2': {
          grid: { x: 6, y: 6, w: 42, h: 100 },
          type: 'lens',
        },
        '6': {
          grid: { x: 0, y: 6, w: 6, h: 6, sectionId: 'section1' },
          type: 'lens',
        },
        '7': {
          grid: { x: 6, y: 0, w: 42, h: 12, sectionId: 'section1' },
          type: 'lens',
        },
      };
      const newLayout = runPanelPlacementStrategy(PlacementStrategy.findTopLeftMostOpenSpace, {
        currentLayout: {
          ...mockedLayout,
          panels,
        },
        newPanel: {
          uuid: 'newPanel',
          type: 'panelType',
          grid: { w: 6, h: 6, sectionId: 'section1' },
        },
      });
      const expectedPanels = {
        ...panels, // other panels don't move with this strategy
        newPanel: {
          type: 'panelType',
          grid: {
            x: 0,
            y: 12, // maxY is 12 for section1; maxY of 100 in section 0 is ignored
            w: 6,
            h: 6,
            sectionId: 'section1',
          },
        },
      };
      expect(newLayout.panels).toEqual(expectedPanels);
    });

    it('preserves section panels when placing a top-level panel on a section-only dashboard', () => {
      // Dashboard where every existing panel lives inside a section (no top-level panels).
      const currentLayout: DashboardLayout = {
        panels: {
          '1': {
            grid: { x: 0, y: 0, w: 6, h: 6, sectionId: 'section1' },
            type: 'testPanelType',
          },
        },
        sections: {
          section1: { grid: { y: 0 }, title: 'Section One', collapsed: false },
        },
        pinnedPanels: {},
      };

      const newLayout = runPanelPlacementStrategy(PlacementStrategy.findTopLeftMostOpenSpace, {
        currentLayout,
        // Incoming embeddables are placed at the top level (no sectionId).
        newPanel: { uuid: 'newPanel', type: 'panelType', grid: { w: 6, h: 6 } },
      });

      expect(newLayout.panels).toEqual({
        '1': {
          grid: { x: 0, y: 0, w: 6, h: 6, sectionId: 'section1' },
          type: 'testPanelType',
        },
        // section1 takes row 0, so the first row after it is row 1
        newPanel: { type: 'panelType', grid: { x: 0, y: 1, w: 6, h: 6 } },
      });
      expect(newLayout.sections).toEqual(currentLayout.sections);
    });

    describe('top-level panel on a dashboard with sections', () => {
      // Top-level panels on rows 0-5, then section1 on row 6 and section2 on row 7
      const layoutWithSections = getMockLayoutWithSections();
      const placeTopLevelPanel = (
        currentLayout: DashboardLayout,
        uuid: string,
        grid: { w: number; h: number },
        beside?: string
      ) =>
        runPanelPlacementStrategy(PlacementStrategy.findTopLeftMostOpenSpace, {
          currentLayout,
          newPanel: { uuid, type: 'panelType', grid },
          beside,
        });

      it('places the panel after the last section, not in open space above the sections', () => {
        const newLayout = placeTopLevelPanel(layoutWithSections, 'newPanel', { w: 6, h: 6 });

        // columns 12-47 of rows 0-5 are open, but they are drawn above the sections
        expect(newLayout.panels.newPanel.grid).toEqual({ x: 0, y: 8, w: 6, h: 6 });
        expect(newLayout.sections).toEqual(layoutWithSections.sections);
      });

      it('fills open space among the panels after the last section', () => {
        const currentLayout: DashboardLayout = {
          ...layoutWithSections,
          panels: {
            ...layoutWithSections.panels,
            '5': { grid: { x: 0, y: 8, w: 24, h: 6 }, type: 'testPanelType' },
          },
        };

        const newLayout = placeTopLevelPanel(currentLayout, 'newPanel', { w: 24, h: 6 });

        expect(newLayout.panels.newPanel.grid).toEqual({ x: 24, y: 8, w: 24, h: 6 });
      });

      it('keeps panels that are placed one after another together after the last section', () => {
        const withFirstLine = placeTopLevelPanel(layoutWithSections, 'first', { w: 48, h: 10 });
        const withSecondLine = placeTopLevelPanel(
          withFirstLine,
          'second',
          { w: 48, h: 10 },
          'first'
        );

        expect(withSecondLine.panels.first.grid).toEqual({ x: 0, y: 8, w: 48, h: 10 });
        expect(withSecondLine.panels.second.grid).toEqual({ x: 0, y: 18, w: 48, h: 10 });
      });

      it('ignores a top-level panel above the sections that reaches below the last section row', () => {
        const currentLayout: DashboardLayout = {
          ...layoutWithSections,
          panels: {
            ...layoutWithSections.panels,
            // drawn above section1, although its rows 0-19 overlap the rows after the last section
            '1': { grid: { x: 0, y: 0, w: 6, h: 20 }, type: 'testPanelType' },
          },
        };

        const newLayout = placeTopLevelPanel(currentLayout, 'newPanel', { w: 6, h: 6 });

        expect(newLayout.panels.newPanel.grid).toEqual({ x: 0, y: 8, w: 6, h: 6 });
      });
    });

    it('place panel beside another panel', () => {
      const panels: DashboardLayout['panels'] = {
        ...getMockLayout().panels,
        '3': {
          grid: { x: 6, y: 6, w: 6, h: 6 }, // below panel 2
          type: 'testPanelType',
        },
      };

      const newLayout = runPanelPlacementStrategy(PlacementStrategy.findTopLeftMostOpenSpace, {
        currentLayout: { panels, sections: {}, pinnedPanels: {} },
        newPanel: { uuid: 'newPanel', type: 'panelType', grid: { w: 6, h: 6 } },
        beside: '3',
      });
      const expectedPanels = {
        ...panels, // other panels don't move with this strategy
        newPanel: {
          type: 'panelType',
          grid: {
            // place beside panel 3
            x: 0,
            y: 6,
            w: 6,
            h: 6,
          },
        },
      };
      expect(newLayout.panels).toEqual(expectedPanels);
    });
  });
});

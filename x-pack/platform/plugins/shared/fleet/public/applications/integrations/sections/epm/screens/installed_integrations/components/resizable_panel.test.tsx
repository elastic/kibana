/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";

import { ResizablePanel } from "./resizable_panel";

describe("ResizablePanel", () => {
  const renderPanel = () =>
    render(
      <ResizablePanel
        title="Panel title"
        content={<div>Panel content</div>}
        onClose={jest.fn()}
      />
    );

  it('labels the toggle button "Collapse panel" when the panel is expanded', () => {
    renderPanel();

    expect(
      screen.getByRole("button", { name: "Collapse panel" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Expand panel" })
    ).not.toBeInTheDocument();
  });

  it('labels the toggle button "Expand panel" when the panel is collapsed', () => {
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Collapse panel" }));

    expect(
      screen.getByRole("button", { name: "Expand panel" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Collapse panel" })
    ).not.toBeInTheDocument();
  });

  it('switches back to "Collapse panel" after expanding again', () => {
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Collapse panel" }));
    fireEvent.click(screen.getByRole("button", { name: "Expand panel" }));

    expect(
      screen.getByRole("button", { name: "Collapse panel" })
    ).toBeInTheDocument();
  });
});

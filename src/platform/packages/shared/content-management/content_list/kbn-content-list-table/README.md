# @kbn/content-list-table

Displays content items using EUI's table and Content List state. See [Tables and columns](../../../../../../../docs-dev/content-list/table.md) for presets, layout, and custom columns, and [Actions and selection](../../../../../../../docs-dev/content-list/actions.md) for row actions.

## Column layout internals

Preset sizes live in their column builders. Text-bearing presets generally use a `max-content` minimum to fit translated headers. The Name preset has a fixed minimum so long item titles can wrap. The actions preset derives its preferred width from the action count.

An unsized CSS pseudo-cell after each row absorbs surplus width. It adds no DOM cell to the table. At viewports of 2560px or more, the table sets a CSS variable that widens the Name column to 90em. The Name cell switches to a wrapping row at the same breakpoint.

# Hierarchy Pie Tree - Khan

A Power BI **custom visual** that draws a hierarchy as a horizontal tree of **pie / donut
nodes**. Each node summarises everything beneath it, the tree **expands and collapses** as you
drill, and clicking **cross-filters** the rest of the report. It supports up to **7 levels**
of hierarchy and **totals correctly at every level** — including when two sibling categories
share the same display name.

![concept](assets/icon.png)

## Why this visual

Some tree/pie visuals build their hierarchy by looking nodes up **by display name**. When two
different siblings under the same parent happen to share a name, those visuals keep one node
and quietly **drop the other's value**, so the parent (and the grand total) under-reports.

This visual avoids that:

- Every node is keyed by its **full path** through the hierarchy, not by bare name, so nothing
  is overwritten while values are accumulated.
- The measure is **summed** into every node along the path and into the root, so
  `root value === grand total === the value a native Matrix shows`, by construction.
- Blank category values become an explicit `(Blank)` node instead of being dropped.
- The data-reduction cap is **30,000 rows**, so large hierarchies aren't silently truncated.

> **Duplicate names, different rows.** The total is always correct (values are summed). Whether
> two siblings that *share a name* appear as **two nodes** or get merged into **one** depends on
> the fields you supply. The visual only sees the values you give it: if a level carries only a
> display *name*, two otherwise-distinct members with the same name collapse into one node
> (their values still add up correctly). To keep them separate, add a distinguishing column
> (an id/code) as its own level, or use a label that already includes the id.

## What it looks like

```
                                        ○ Region A ─┬─ ○ Store 1
              (pie of children)         │           └─ ○ Store 2
  ● Total ────┼──────────────────────── ◑ Region B ─┬─ ○ Store 3
              │                         │           └─ ○ Store 4
              └──────────────────────── ◔ Region C ─── ○ Store 5
```

Each glyph is a donut whose slices show the breakdown of that node's children; leaves are a
single solid donut. Node size scales with value. Collapsed parents show a dashed ring.

## Typical uses

- **Sales** → Region → Country → City → Store, summing revenue.
- **Org chart** → Division → Department → Team, summing headcount or cost.
- **Products** → Category → Sub-category → Product, summing units or margin.
- **Accounts** → Company → Cost centre → GL account, summing amount.

Anything that is *a grouping hierarchy plus one numeric measure to roll up* fits.

## Fields

- **Category levels** — one or more grouping columns, **top level first** (the order you drop
  them is the drill order). Up to **7** levels.
- **Value** — the single numeric measure to sum across the hierarchy.

Put a native **Matrix** beside it with the same fields and filters to confirm the totals match.

## Build

You need Node.js 18+ (tested on 22). `powerbi-visuals-tools` is a dev dependency, so the
`pbiviz` CLI is available via `npx` after `npm install` — no global install required.

```bash
npm install
npx pbiviz package     # outputs dist/hierarchyPieTree...<version>.pbiviz
```

For live dev mode (`npx pbiviz start`), run `npx pbiviz --install-cert` once and trust the
certificate. On Windows that step needs PowerShell 7 (`pwsh`) on your PATH; it is **not**
required just to `package` the visual.

## Import into a report

1. Power BI Desktop → **Visualizations pane → ⋯ → Import a visual from a file**.
2. Choose the `.pbiviz` from `dist/`.
3. Drop it on the page, add your **Category levels** (top level first) and a **Value** measure.

## Interactions

- **Click a node** — expands / collapses that branch. The **root** expands or collapses the
  whole tree; **leaves** have nothing to toggle. What a node click does is configurable (see
  *Interactions* below).
- **Click a link** — cross-filters the report/visual to the node the link leads to.
  Ctrl / Cmd-click to multi-select.
- **Click empty space** — clears the selection.
- **Right-click** — native context menu.
- **Hover** — tooltip with the node's value.
- **Keyboard** — Tab to focus a node, **Enter / Space** to activate, **← / →** to collapse /
  expand, **↑ / ↓** to move between nodes.

## Format options

**Data labels**
- Show labels / show value.
- Font family, size, bold, italic, colour.
- Placement: *Auto* (beside the node) or *Custom* X / Y offset (offset 0,0 sits the label on
  top of the node).
- Wrap text + wrap width.
- Optional translucent background plate (colour + opacity) behind the label.

**Nodes**
- Min / max radius (node size range).
- Donut hole %.
- Expand largest branch by default.

**Branch colors**
- *Automatic* — a built-in qualitative palette.
- *Color scheme* — pick from Tableau 10, Category 10, Set 2/3, Paired, Dark 2, Pastel 1.
- *Custom per branch* — a colour picker per top-level node; the choice persists per member.
- In every mode, a branch's children are shaded from the same colour family, so each pie stays
  a readable single-family breakdown.

**Links**
- Colour: branch colour, neutral grey, or a custom colour.
- Min / max width (width scales with the value flowing through the link).
- Curved or straight.
- Opacity.

**Interactions**
- Node click action: *Expand / collapse only*, *Cross-filter only*, or *Both*.

## Accessibility

Keyboard-navigable nodes, high-contrast theme support (glyphs, links and labels adapt to the
Windows high-contrast palette), and rendering events for reliable export/print.

## Notes

- This is an **uncertified** custom visual. If your tenant blocks uncertified visuals in the
  Power BI Service, an admin will need to allow it, or you can submit it to AppSource for
  certification.
- The aggregation logic is the important, verifiable part (`src/visual.ts → buildTree`, with a
  standalone check in `test/aggregation.test.mjs`). The d3 rendering is a faithful re-creation
  of the pie-tree look; tweak spacing, colours and label placement to taste.

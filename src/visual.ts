"use strict";

import powerbi from "powerbi-visuals-api";
import * as d3 from "d3";

import { FormattingSettingsService, formattingSettings } from "powerbi-visuals-utils-formattingmodel";
import { VisualSettings } from "./settings";

import IVisual = powerbi.extensibility.visual.IVisual;
import VisualConstructorOptions = powerbi.extensibility.visual.VisualConstructorOptions;
import VisualUpdateOptions = powerbi.extensibility.visual.VisualUpdateOptions;
import IVisualHost = powerbi.extensibility.visual.IVisualHost;
import IVisualEventService = powerbi.extensibility.IVisualEventService;
import ISelectionManager = powerbi.extensibility.ISelectionManager;
import ISelectionId = powerbi.visuals.ISelectionId;
import DataView = powerbi.DataView;
import DataViewCategoryColumn = powerbi.DataViewCategoryColumn;
import PrimitiveValue = powerbi.PrimitiveValue;

/**
 * Internal tree node.
 * `key` is the FULL PATH key (e.g. "||Region A||Store 1"), which is what keeps
 * aggregation correct: nodes are accumulated by path rather than by bare display
 * name, so nothing is overwritten as values are summed into each node along the
 * path and into the root.
 */
interface TNode {
    name: string;
    key: string;
    value: number;
    depth: number;
    children: Map<string, TNode>;
    childList: TNode[];
    rowIndex: number;        // a representative source row (for building selection id)
    level: number;           // category column index this node sits at (0-based); -1 for root
    identity: ISelectionId | null;
    rootColorKey: string;    // top-level ancestor's family colour -> drives link colour
    color: string;           // this node's own glyph/slice colour (a shade of the family)
}

export class Visual implements IVisual {
    private host: IVisualHost;
    private selectionManager: ISelectionManager;
    private tooltipService: powerbi.extensibility.ITooltipService;
    private events: IVisualEventService;
    private formattingService: FormattingSettingsService;
    private settings: VisualSettings;

    private root: TNode | null = null;      // last-built tree (for keyboard root actions)
    private focusKey: string | null = null; // node key to refocus after a keyboard re-render
    private categories: DataViewCategoryColumn[] | null = null; // last category columns (for colours)
    private lblViewW = 0;                    // viewport width, for label fit calculations
    private lblMarginLeft = 0;               // left margin, so labels know their absolute X

    // high-contrast theme (populated each update from the host colour palette)
    private hc = false;
    private hcFore = "#000000";
    private hcBack = "#ffffff";
    private hcSelected = "#000000";

    private svg: d3.Selection<SVGSVGElement, unknown, null, undefined>;
    private gLinks: d3.Selection<SVGGElement, unknown, null, undefined>;
    private gNodes: d3.Selection<SVGGElement, unknown, null, undefined>;

    private collapsed: Set<string> = new Set<string>();   // persisted collapse state
    private initialized = false;                          // first-render collapse applied yet?
    private lastOptions: VisualUpdateOptions;             // last update() args, for re-render on interaction

    constructor(options: VisualConstructorOptions) {
        this.host = options.host;
        this.selectionManager = this.host.createSelectionManager();
        this.tooltipService = this.host.tooltipService;
        this.events = this.host.eventService;
        this.formattingService = new FormattingSettingsService();

        this.svg = d3.select(options.element)
            .append("svg")
            .classed("hpt-svg", true);
        this.gLinks = this.svg.append("g").classed("hpt-links", true);
        this.gNodes = this.svg.append("g").classed("hpt-nodes", true);

        // clear selection on background click
        this.svg.on("click", () => {
            this.selectionManager.clear().then(() => this.refresh());
        });

        // native context menu
        this.svg.on("contextmenu", (event: MouseEvent) => {
            this.selectionManager.showContextMenu({} as ISelectionId, { x: event.clientX, y: event.clientY });
            event.preventDefault();
        });
    }

    public update(options: VisualUpdateOptions): void {
        this.lastOptions = options;
        const dataView: DataView | undefined = options.dataViews && options.dataViews[0];
        this.settings = this.formattingService.populateFormattingSettingsModel(VisualSettings, dataView);

        this.events.renderingStarted(options);
        this.readHighContrast();

        const width = Math.max(50, options.viewport.width);
        const height = Math.max(50, options.viewport.height);
        this.svg.attr("width", width).attr("height", height);

        if (!dataView || !dataView.categorical || !dataView.categorical.categories ||
            dataView.categorical.categories.length === 0) {
            this.clear();
            this.showLandingPage(width, height);
            this.events.renderingFinished(options);
            return;
        }
        this.hideLandingPage();

        try {
        const categories = dataView.categorical.categories;
        this.categories = categories;
        const measureCol = dataView.categorical.values && dataView.categorical.values[0]
            ? dataView.categorical.values[0]
            : null;
        const measureVals: PrimitiveValue[] = measureCol ? measureCol.values : [];

        const root = this.buildTree(categories, measureVals);
        this.root = root;
        this.prune(root);                       // drop existing-but-now-gone collapse keys
        if (!this.initialized) {                // first render: show only the top level,
            this.initCollapse(root);            // like the original visual — expand on click
            this.initialized = true;
        }
        this.assignColors(root, categories);

        // ---- layout (collapse-aware) ----
        // Reserve more room on the right (leaf labels are long) and a moderate left
        // gutter; both scale with the viewport so labels have space to wrap into.
        const margin = {
            top: 16,
            right: Math.max(150, Math.min(320, width * 0.34)),
            bottom: 16,
            left: Math.max(100, Math.min(220, width * 0.18))
        };
        const innerW = Math.max(10, width - margin.left - margin.right);
        const innerH = Math.max(10, height - margin.top - margin.bottom);
        this.lblViewW = width;
        this.lblMarginLeft = margin.left;

        const childrenAccessor = (d: TNode): TNode[] | null =>
            (this.collapsed.has(d.key) ? null : (d.childList.length ? d.childList : null));

        const h = d3.hierarchy<TNode>(root, childrenAccessor);
        const layout = d3.tree<TNode>().size([innerH, innerW]);
        const rootPoint = layout(h);

        this.gLinks.attr("transform", `translate(${margin.left},${margin.top})`);
        this.gNodes.attr("transform", `translate(${margin.left},${margin.top})`);

        const maxValue = d3.max(rootPoint.descendants(), d => d.data.value) || 1;
        const minR = Math.max(2, this.settings.nodes.minRadius.value);
        const maxR = Math.max(minR, this.settings.nodes.maxRadius.value);
        const radiusOf = (v: number): number =>
            minR + (maxR - minR) * Math.sqrt(Math.max(0, v) / maxValue);

        this.renderLinks(rootPoint);
        this.renderNodes(rootPoint, radiusOf, options);

        this.events.renderingFinished(options);
        } catch (e) {
            this.events.renderingFailed(options, String(e));
        }
    }

    private readHighContrast(): void {
        const palette: any = this.host.colorPalette;
        this.hc = !!(palette && palette.isHighContrast);
        if (this.hc) {
            this.hcFore = (palette.foreground && palette.foreground.value) || "#000000";
            this.hcBack = (palette.background && palette.background.value) || "#ffffff";
            this.hcSelected = (palette.foregroundSelected && palette.foregroundSelected.value) || this.hcFore;
        }
    }

    // ---------------------------------------------------------------------
    // AGGREGATION (the fix): walk every source row, accumulate by PATH key,
    // SUM the measure into each node along the path, and into the root.
    // Result: root.value === grand total === native matrix total, always.
    // ---------------------------------------------------------------------
    private buildTree(categories: DataViewCategoryColumn[], measureVals: PrimitiveValue[]): TNode {
        const rowCount = categories[0].values.length;
        const root: TNode = {
            name: "Total", key: "", value: 0, depth: 0, level: -1,
            children: new Map(), childList: [], rowIndex: 0,
            identity: null, rootColorKey: "", color: ""
        };

        for (let i = 0; i < rowCount; i++) {
            const v = this.toNumber(measureVals[i]);
            root.value += v;                     // <-- every row counts; nothing is dropped

            let node = root;
            let path = "";
            for (let c = 0; c < categories.length; c++) {
                const raw = categories[c].values[i];
                const label = (raw === null || raw === undefined || raw === "")
                    ? "(Blank)" : String(raw);
                path += "||" + label;            // composite path => no name collisions

                let child = node.children.get(path);
                if (!child) {
                    child = {
                        name: label, key: path, value: 0, depth: c + 1, level: c,
                        children: new Map(), childList: [], rowIndex: i,
                        identity: null, rootColorKey: "", color: ""
                    };
                    node.children.set(path, child);
                    node.childList.push(child);
                }
                child.value += v;                // <-- SUM (original visual failed to do this)
                node = child;
            }
        }

        // build selection ids (cross-filter): chain category columns down to each node
        this.buildSelectionIds(root, categories);
        // stable ordering: largest first
        this.sortDesc(root);
        return root;
    }

    private buildSelectionIds(node: TNode, categories: DataViewCategoryColumn[]): void {
        for (const child of node.childList) {
            const builder = this.host.createSelectionIdBuilder();
            for (let c = 0; c <= child.level; c++) {
                builder.withCategory(categories[c], child.rowIndex);
            }
            child.identity = builder.createSelectionId();
            this.buildSelectionIds(child, categories);
        }
    }

    private sortDesc(node: TNode): void {
        node.childList.sort((a, b) => b.value - a.value);
        node.childList.forEach(c => this.sortDesc(c));
    }

    private initCollapse(root: TNode): void {
        // Collapse every branch below the first level so the initial view is just the
        // root + its immediate children (the first-level categories), each drawn as a pie that
        // summarises what's underneath. The user drills in by clicking. Without this the
        // full hierarchy (hundreds of leaves) renders at once and labels overlap.
        const walk = (n: TNode) => {
            if (n.depth >= 1 && n.childList.length > 0) this.collapsed.add(n.key);
            n.childList.forEach(walk);
        };
        walk(root);

        // Optionally open the single largest top-level branch by default (childList is
        // sorted largest-first), matching the original visual's "expand top node" default.
        if (this.settings.nodes.expandTop.value && root.childList.length > 0) {
            this.collapsed.delete(root.childList[0].key);
        }
    }

    private toggleAll(root: TNode): void {
        // Used when the root node is clicked: fully expand, or fully collapse, everything.
        const expandable: string[] = [];
        const walk = (n: TNode) => {
            if (n.depth >= 1 && n.childList.length > 0) expandable.push(n.key);
            n.childList.forEach(walk);
        };
        walk(root);
        const anyExpanded = expandable.some(k => !this.collapsed.has(k));
        if (anyExpanded) expandable.forEach(k => this.collapsed.add(k));   // collapse all
        else expandable.forEach(k => this.collapsed.delete(k));           // expand all
    }

    private refresh(): void {
        if (this.lastOptions) this.update(this.lastOptions);
    }

    // Shared node activation for both mouse click and keyboard Enter/Space. The action
    // is user-configurable via the Interactions card: toggle, cross-filter, or both.
    private activateNode(event: MouseEvent | KeyboardEvent, node: TNode): void {
        const action = this.settings.interactions.nodeClick.value.value;
        const doToggle = action === "toggle" || action === "both";
        const doFilter = action === "filter" || action === "both";

        if (doToggle) {
            if (node.level === -1 && this.root) {
                this.toggleAll(this.root);                 // root -> expand-all / collapse-all
                this.focusKey = node.key;
            } else if (node.childList.length > 0) {
                if (this.collapsed.has(node.key)) this.collapsed.delete(node.key);
                else this.collapsed.add(node.key);
                this.focusKey = node.key;
            }
        }

        if (doFilter && node.identity) {
            const multi = !!(event.ctrlKey || event.metaKey);
            this.selectionManager.select(node.identity, multi).then(() => this.refresh());
        } else if (doToggle) {
            this.refresh();
        }
    }

    private prune(root: TNode): void {
        // forget collapse keys that no longer exist in the new data
        const alive = new Set<string>();
        const walk = (n: TNode) => { alive.add(n.key); n.childList.forEach(walk); };
        walk(root);
        for (const k of Array.from(this.collapsed)) {
            if (!alive.has(k)) this.collapsed.delete(k);
        }
    }

    private assignColors(root: TNode, categories: DataViewCategoryColumn[]): void {
        // Each first-level branch gets a FAMILY base colour; within a branch siblings are
        // spread across lightness shades of that base (paintChildren), so a node's pie is
        // a readable breakdown. The family base comes from the Branch colors card:
        // automatic (Tableau10), a chosen scheme, or a per-branch custom colour.
        const mode = this.settings.colors.mode.value.value;
        const schemeName = this.settings.colors.scheme.value.value;
        const palette = (mode === "scheme" ? Visual.SCHEMES[schemeName] : d3.schemeTableau10) || d3.schemeTableau10;
        const ordinal = d3.scaleOrdinal<string, string>(palette as string[]);

        root.childList.forEach(top => {
            let base = ordinal(top.name);
            if (mode === "custom") {
                const persisted = this.readCategoryColor(categories, top.rowIndex);
                if (persisted) base = persisted;
            }
            top.rootColorKey = base;
            top.color = base;
            this.paintChildren(top);
        });
    }

    private static readonly SCHEMES: { [k: string]: readonly string[] } = {
        tableau10: d3.schemeTableau10,
        category10: d3.schemeCategory10,
        set2: d3.schemeSet2,
        set3: d3.schemeSet3,
        paired: d3.schemePaired,
        dark2: d3.schemeDark2,
        pastel1: d3.schemePastel1
    };

    // Read a persisted per-branch colour off the top-level category's metadata objects.
    private readCategoryColor(categories: DataViewCategoryColumn[], rowIndex: number): string | null {
        const objs = categories[0].objects as any;
        const o = objs && objs[rowIndex];
        const fill = o && o.colors && o.colors.fill;
        if (!fill) return null;
        if (typeof fill === "string") return fill;
        return fill.solid && fill.solid.color ? fill.solid.color : null;
    }

    private paintChildren(node: TNode): void {
        const kids = node.childList;
        const n = kids.length;
        if (n === 0) return;
        const parent = d3.hsl(node.color);
        const sat = Math.max(0.25, parent.s);
        kids.forEach((child, i) => {
            const t = n === 1 ? 0.5 : i / (n - 1);       // 0 (dark) .. 1 (light)
            const l = 0.34 + 0.44 * t;                   // spread lightness 0.34 .. 0.78
            child.color = d3.hsl(parent.h, sat, l).formatHex();
            child.rootColorKey = node.rootColorKey;      // family colour drives links
            this.paintChildren(child);
        });
    }

    // ---------------------------------------------------------------------
    // RENDER
    // ---------------------------------------------------------------------
    private renderLinks(rootPoint: d3.HierarchyPointNode<TNode>): void {
        const self = this;
        const cfg = this.settings.links;

        const linkGen = d3.linkHorizontal<d3.HierarchyPointLink<TNode>, d3.HierarchyPointNode<TNode>>()
            .x(d => d.y)
            .y(d => d.x);
        // curved (bezier) or straight, per the Links card
        const pathOf = cfg.curved.value
            ? (linkGen as any)
            : (d: d3.HierarchyPointLink<TNode>) => `M${d.source.y},${d.source.x}L${d.target.y},${d.target.x}`;

        // stroke width scales with the value flowing down the link (top-level links
        // thick, deep-leaf links thin), between the configured min and max.
        const total = rootPoint.data.value || 1;
        const minW = Math.max(0.5, cfg.minWidth.value);
        const maxW = Math.max(minW, cfg.maxWidth.value);
        const widthOf = (d: d3.HierarchyPointLink<TNode>): number =>
            minW + (maxW - minW) * Math.max(0, Math.min(1, d.target.data.value / total));

        const src = cfg.colorSource.value.value;
        const customColor = cfg.customColor.value.value;
        const colorOf = (d: d3.HierarchyPointLink<TNode>): string =>
            self.hc ? self.hcFore                        // high-contrast: theme foreground
            : src === "neutral" ? "#c9ccd3"
            : src === "custom" ? customColor
            : (d.target.data.rootColorKey || "#bbb");

        const baseOpacity = Math.min(1, Math.max(0, cfg.opacity.value / 100));

        const selectedIds = this.selectionManager.getSelectionIds() as ISelectionId[];
        const anySelected = selectedIds.length > 0;

        const links = this.gLinks.selectAll<SVGPathElement, d3.HierarchyPointLink<TNode>>("path.hpt-link")
            .data(rootPoint.links(), d => d.target.data.key);

        links.exit().transition().duration(300).attr("opacity", 0).remove();

        const enter = links.enter().append("path")
            .classed("hpt-link", true)
            .attr("fill", "none")
            .attr("stroke", "#c9ccd3")
            .attr("stroke-opacity", 0.55)
            .attr("opacity", 0);

        const merged = enter.merge(links);

        // Clicking a LINK cross-filters the page/visual to the node it leads to.
        merged.style("cursor", "pointer")
            .on("click", function (event: MouseEvent, d) {
                event.stopPropagation();
                const target = d.target.data;
                if (target.identity) {
                    self.selectionManager
                        .select(target.identity, event.ctrlKey || event.metaKey)
                        .then(() => self.refresh());
                }
            });

        merged.transition().duration(350)
            .attr("opacity", d => (!anySelected ? 1 : (self.isSelected(d.target.data, selectedIds) ? 1 : 0.15)) * baseOpacity)
            .attr("stroke", colorOf)
            .attr("stroke-width", widthOf)
            .attr("d", pathOf as any);
    }

    private renderNodes(
        rootPoint: d3.HierarchyPointNode<TNode>,
        radiusOf: (v: number) => number,
        options: VisualUpdateOptions
    ): void {
        const self = this;
        const innerPct = Math.min(90, Math.max(0, this.settings.nodes.innerRadiusPct.value)) / 100;

        // current cross-filter selection, so dimming survives collapse re-layouts
        const selectedIds = this.selectionManager.getSelectionIds() as ISelectionId[];
        const anySelected = selectedIds.length > 0;
        const opacityFor = (n: TNode): number =>
            !anySelected ? 1 : (self.isSelected(n, selectedIds) ? 1 : 0.35);

        const nodes = this.gNodes.selectAll<SVGGElement, d3.HierarchyPointNode<TNode>>("g.hpt-node")
            .data(rootPoint.descendants(), d => d.data.key);

        nodes.exit().transition().duration(300).attr("opacity", 0).remove();

        const enter = nodes.enter().append("g")
            .classed("hpt-node", true)
            .attr("opacity", 0)
            .attr("transform", d => `translate(${d.y},${d.x})`);

        const merged = enter.merge(nodes);

        merged.transition().duration(350)
            .attr("opacity", d => opacityFor(d.data))
            .attr("transform", d => `translate(${d.y},${d.x})`);

        // draw / redraw the pie-donut glyph for every node
        merged.each(function (d) {
            const g = d3.select(this);
            g.selectAll("*").remove();

            const node = d.data;
            const outerR = radiusOf(node.value);
            const innerR = outerR * innerPct;
            const hasChildren = node.childList.length > 0;
            const isCollapsed = self.collapsed.has(node.key);

            // slices: a node's pie shows the breakdown of its (real) children;
            // a leaf shows a single solid donut in its own colour.
            const slices = node.childList.length
                ? node.childList.map(c => ({ value: Math.max(0, c.value), color: c.color || c.rootColorKey }))
                : [{ value: Math.max(1e-9, node.value), color: node.color || node.rootColorKey || "#888" }];

            const pie = d3.pie<{ value: number; color: string }>().sort(null).value(s => s.value);
            const arc = d3.arc<d3.PieArcDatum<{ value: number; color: string }>>()
                .innerRadius(innerR).outerRadius(outerR);

            // In high-contrast mode every glyph is a theme-background fill with a
            // theme-foreground outline, so shapes stay legible under Windows HC themes.
            g.selectAll("path.hpt-slice")
                .data(pie(slices))
                .enter().append("path")
                .classed("hpt-slice", true)
                .attr("d", arc as any)
                .attr("fill", s => self.hc ? self.hcBack : s.data.color)
                .attr("stroke", self.hc ? self.hcFore : "#fff")
                .attr("stroke-width", self.hc ? 1.5 : 0.75);

            // collapse indicator ring for collapsed parents
            if (hasChildren && isCollapsed) {
                g.append("circle")
                    .attr("r", outerR + 3)
                    .attr("fill", "none")
                    .attr("stroke", self.hc ? self.hcFore : (node.color || node.rootColorKey || "#666"))
                    .attr("stroke-width", 1.5)
                    .attr("stroke-dasharray", "2,2");
            }

            // labels (font, placement, wrapping and background all driven by settings)
            self.drawLabel(g, node, d, outerR);
        });

        const nodeAction = this.settings.interactions.nodeClick.value.value;
        const canFilterNodes = nodeAction === "filter" || nodeAction === "both";
        merged.style("cursor", d =>
            (d.data.childList.length > 0 || (canFilterNodes && d.data.identity)) ? "pointer" : "default");

        // Click activates the node (toggle / filter / both, per the Interactions card).
        merged.on("click", function (event: MouseEvent, d) {
            event.stopPropagation();
            self.activateNode(event, d.data);
        });

        // ---- keyboard navigation (accessibility / certification) ----
        // Each node is focusable; Enter/Space activates, arrows move focus and expand/
        // collapse. Focus order follows the visible descendant order.
        merged
            .attr("tabindex", 0)
            .attr("role", "treeitem")
            .attr("aria-label", d => `${d.data.name}, ${self.formatValue(d.data.value)}`)
            .attr("aria-expanded", d =>
                d.data.childList.length === 0 ? null : (self.collapsed.has(d.data.key) ? "false" : "true"))
            .on("keydown", function (event: KeyboardEvent, d) {
                const node = d.data;
                switch (event.key) {
                    case "Enter":
                    case " ":
                        event.preventDefault();
                        self.activateNode(event, node);
                        break;
                    case "ArrowRight":
                        if (node.childList.length > 0 && self.collapsed.has(node.key)) {
                            self.collapsed.delete(node.key);
                            self.focusKey = node.key;
                            self.refresh();
                        }
                        event.preventDefault();
                        break;
                    case "ArrowLeft":
                        if (node.childList.length > 0 && !self.collapsed.has(node.key)) {
                            self.collapsed.add(node.key);
                            self.focusKey = node.key;
                            self.refresh();
                        }
                        event.preventDefault();
                        break;
                    case "ArrowDown":
                    case "ArrowUp": {
                        const els = self.gNodes.selectAll<SVGGElement, unknown>(".hpt-node").nodes();
                        const i = els.indexOf(this);
                        const next = els[event.key === "ArrowDown" ? i + 1 : i - 1];
                        if (next) (next as SVGGElement).focus();
                        event.preventDefault();
                        break;
                    }
                }
            });

        // restore keyboard focus after a re-render triggered by the keyboard
        if (this.focusKey) {
            const target = merged.filter(d => d.data.key === this.focusKey);
            const el = target.empty() ? null : (target.node() as SVGGElement);
            if (el) el.focus();
            this.focusKey = null;
        }

        // tooltips
        merged.on("mouseover", function (event: MouseEvent, d) {
            self.tooltipService.show({
                dataItems: [
                    { displayName: "Category", value: d.data.name },
                    { displayName: "Value", value: self.formatValue(d.data.value) }
                ],
                identities: d.data.identity ? [d.data.identity as any] : [],
                coordinates: [event.clientX, event.clientY],
                isTouchEvent: false
            });
        }).on("mousemove", function (event: MouseEvent, d) {
            self.tooltipService.move({
                dataItems: [
                    { displayName: "Category", value: d.data.name },
                    { displayName: "Value", value: self.formatValue(d.data.value) }
                ],
                identities: d.data.identity ? [d.data.identity as any] : [],
                coordinates: [event.clientX, event.clientY],
                isTouchEvent: false
            });
        }).on("mouseout", function () {
            self.tooltipService.hide({ immediately: false, isTouchEvent: false });
        });
    }

    // ---------------------------------------------------------------------
    // LABELS: font, colour, placement (auto beside the node, or a custom X/Y
    // offset that can sit the label right on top of the node), optional word
    // wrap, and an optional translucent background plate behind the text.
    // ---------------------------------------------------------------------
    private drawLabel(
        g: any,
        node: TNode,
        d: d3.HierarchyPointNode<TNode>,
        outerR: number
    ): void {
        const L = this.settings.labels;
        if (!L.show.value) return;

        const ff = L.fontFamily.value || "Segoe UI";
        const fs = Math.max(6, L.fontSize.value);
        const color = this.hc ? this.hcFore : L.fontColor.value.value;
        const custom = L.position.value.value === "custom";
        const hasKids = node.childList.length > 0;
        const pad = 6;

        let tx: number, ty: number, anchor: string;
        if (custom) {
            // custom offset from the node centre; anchor centred so X=0,Y=0 overlays it
            tx = L.offsetX.value;
            ty = L.offsetY.value;
            anchor = "middle";
        } else {
            // auto: internal nodes label to the left, leaves to the right
            tx = hasKids ? -(outerR + pad) : (outerR + pad);
            ty = 0;
            anchor = hasKids ? "end" : "start";
        }

        const text = g.append("text")
            .classed("hpt-label", true)
            .attr("text-anchor", anchor)
            .attr("x", tx)
            .attr("y", ty)
            .style("font-family", ff)
            .style("font-size", fs + "px")
            .style("font-weight", L.bold.value ? "700" : "400")
            .style("font-style", L.italic.value ? "italic" : "normal")
            .style("fill", color);

        // How much horizontal room this label has before it would clip at the visual
        // edge. Right-side (leaf) labels are the ones that ran off the edge before.
        const absX = this.lblMarginLeft + d.y;
        let avail: number;
        if (custom) avail = Math.max(40, L.wrapWidth.value || 9999);
        else if (hasKids) avail = absX - outerR - pad - 2;                 // room to the left
        else avail = this.lblViewW - absX - outerR - pad - 2;             // room to the right
        avail = Math.max(40, avail);

        let nameLines: string[];
        if (L.wrap.value && node.name.indexOf(" ") >= 0) {
            // wrap to the user's width if set, but never wider than the available space
            const wUser = L.wrapWidth.value > 0 ? L.wrapWidth.value : avail;
            nameLines = this.wrapLines(text, node.name, Math.min(wUser, avail));
        } else if (!custom) {
            // no wrap: shrink-to-fit with an ellipsis so it never clips at the edge
            nameLines = [this.truncateToWidth(text, node.name, avail)];
        } else {
            nameLines = [node.name];
        }

        const totalLines = nameLines.length + (L.showValue.value ? 1 : 0);
        const lhEm = 1.15;
        const firstDyEm = 0.32 - (totalLines - 1) * lhEm / 2;   // vertically centre the block

        nameLines.forEach((ln, i) => {
            text.append("tspan")
                .attr("x", tx)
                .attr("dy", (i === 0 ? firstDyEm : lhEm) + "em")
                .text(ln);
        });
        if (L.showValue.value) {
            text.append("tspan")
                .attr("x", tx)
                .attr("dy", lhEm + "em")
                .style("font-size", Math.max(8, fs - 1) + "px")
                .style("fill-opacity", "0.75")
                .text(this.formatValue(node.value));
        }

        // In HC mode always plate the label so text stays readable over glyphs/links.
        if (L.background.value || this.hc) {
            const bb = (text.node() as SVGTextElement).getBBox();
            const p = 3;
            g.insert("rect", () => text.node() as SVGTextElement)
                .attr("x", bb.x - p).attr("y", bb.y - p)
                .attr("width", bb.width + 2 * p).attr("height", bb.height + 2 * p)
                .attr("rx", 3)
                .attr("fill", this.hc ? this.hcBack : L.backgroundColor.value.value)
                .attr("fill-opacity", this.hc ? 1 : Math.min(1, Math.max(0, L.backgroundOpacity.value / 100)))
                .attr("pointer-events", "none");
        }
    }

    private wrapLines(
        text: any,
        str: string,
        maxWidth: number
    ): string[] {
        const words = str.split(/\s+/);
        const meas = text.append("tspan").attr("x", -9999);
        const lines: string[] = [];
        let cur = "";
        for (const w of words) {
            const test = cur ? cur + " " + w : w;
            meas.text(test);
            if ((meas.node() as SVGTextElement).getComputedTextLength() > maxWidth && cur) {
                lines.push(cur);
                cur = w;
            } else {
                cur = test;
            }
        }
        if (cur) lines.push(cur);
        meas.remove();
        return lines.length ? lines : [str];
    }

    // Shrink a single line to fit maxWidth, appending an ellipsis when it's clipped.
    private truncateToWidth(text: any, str: string, maxWidth: number): string {
        const meas = text.append("tspan").attr("x", -9999);
        meas.text(str);
        if ((meas.node() as SVGTextElement).getComputedTextLength() <= maxWidth) {
            meas.remove();
            return str;
        }
        let lo = 0, hi = str.length;
        while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            meas.text(str.slice(0, mid) + "…");
            if ((meas.node() as SVGTextElement).getComputedTextLength() <= maxWidth) lo = mid;
            else hi = mid - 1;
        }
        meas.remove();
        return lo > 0 ? str.slice(0, lo).trimEnd() + "…" : "…";
    }

    private isSelected(node: TNode, ids: ISelectionId[]): boolean {
        if (!node.identity) return false;
        return ids.some(id => (id as any).equals
            ? (id as any).equals(node.identity)
            : JSON.stringify(id) === JSON.stringify(node.identity));
    }

    // ---------------------------------------------------------------------
    private toNumber(v: PrimitiveValue): number {
        if (v === null || v === undefined) return 0;
        const n = typeof v === "number" ? v : parseFloat(String(v));
        return isNaN(n) ? 0 : n;
    }

    private formatValue(v: number): string {
        const abs = Math.abs(v);
        const sign = v < 0 ? "-" : "";
        if (abs >= 1e9) return sign + (abs / 1e9).toFixed(2) + "B";
        if (abs >= 1e6) return sign + (abs / 1e6).toFixed(2) + "M";
        if (abs >= 1e3) return sign + (abs / 1e3).toFixed(2) + "K";
        return v.toFixed(2);
    }

    private clear(): void {
        this.gLinks.selectAll("*").remove();
        this.gNodes.selectAll("*").remove();
    }

    // Friendly prompt shown when the visual has no fields yet.
    private showLandingPage(width: number, height: number): void {
        const fore = this.hc ? this.hcFore : "#666666";
        const sub = this.hc ? this.hcFore : "#999999";
        let g = this.svg.select<SVGGElement>("g.hpt-landing");
        if (g.empty()) {
            g = this.svg.append("g").classed("hpt-landing", true) as any;
            g.append("text").classed("hpt-landing-title", true)
                .attr("text-anchor", "middle").attr("font-size", "16px").attr("font-weight", "600");
            g.append("text").classed("hpt-landing-sub", true)
                .attr("text-anchor", "middle").attr("font-size", "12px");
        }
        g.attr("transform", `translate(${width / 2},${height / 2})`);
        g.select(".hpt-landing-title")
            .attr("fill", fore).attr("dy", "-0.4em")
            .text("Hierarchy Pie Tree");
        g.select(".hpt-landing-sub")
            .attr("fill", sub).attr("dy", "1.2em")
            .text("Add Category levels (top level first) and a Value measure to begin.");
    }

    private hideLandingPage(): void {
        this.svg.select("g.hpt-landing").remove();
    }

    public getFormattingModel(): powerbi.visuals.FormattingModel {
        this.applyCustomColorSlices();
        return this.formattingService.buildFormattingModel(this.settings);
    }

    // When "Custom per branch" is selected, expose one colour picker per top-level
    // node, each bound (by selector) to that branch so the choice persists per value.
    private applyCustomColorSlices(): void {
        const card = this.settings.colors;
        card.slices = [card.mode, card.scheme];
        if (card.mode.value.value !== "custom" || !this.root) return;

        for (const top of this.root.childList) {
            const selector = top.identity ? (top.identity as any).getSelector() : undefined;
            card.slices.push(new formattingSettings.ColorPicker({
                name: "fill",
                displayName: top.name,
                value: { value: top.color || "#888888" },
                selector
            }));
        }
    }
}

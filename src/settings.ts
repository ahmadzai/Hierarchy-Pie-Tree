import { formattingSettings } from "powerbi-visuals-utils-formattingmodel";

import FormattingSettingsCard = formattingSettings.SimpleCard;
import FormattingSettingsModel = formattingSettings.Model;

class LabelsCard extends FormattingSettingsCard {
    show = new formattingSettings.ToggleSwitch({
        name: "show",
        displayName: "Show labels",
        value: true
    });
    showValue = new formattingSettings.ToggleSwitch({
        name: "showValue",
        displayName: "Show value",
        value: true
    });

    // ---- font ----
    fontFamily = new formattingSettings.FontPicker({
        name: "fontFamily",
        displayName: "Font family",
        value: "Segoe UI"
    });
    fontSize = new formattingSettings.NumUpDown({
        name: "fontSize",
        displayName: "Font size (px)",
        value: 11
    });
    bold = new formattingSettings.ToggleSwitch({
        name: "bold",
        displayName: "Bold",
        value: false
    });
    italic = new formattingSettings.ToggleSwitch({
        name: "italic",
        displayName: "Italic",
        value: false
    });
    fontColor = new formattingSettings.ColorPicker({
        name: "fontColor",
        displayName: "Font color",
        value: { value: "#333333" }
    });

    // ---- placement ----
    position = new formattingSettings.ItemDropdown({
        name: "position",
        displayName: "Placement",
        items: [
            { value: "auto", displayName: "Auto (beside node)" },
            { value: "custom", displayName: "Custom (X / Y offset)" }
        ],
        value: { value: "auto", displayName: "Auto (beside node)" }
    });
    offsetX = new formattingSettings.NumUpDown({
        name: "offsetX",
        displayName: "X offset (px)",
        value: 0
    });
    offsetY = new formattingSettings.NumUpDown({
        name: "offsetY",
        displayName: "Y offset (px)",
        value: 0
    });

    // ---- wrapping ----
    wrap = new formattingSettings.ToggleSwitch({
        name: "wrap",
        displayName: "Wrap text",
        value: false
    });
    wrapWidth = new formattingSettings.NumUpDown({
        name: "wrapWidth",
        displayName: "Wrap width (px)",
        value: 120
    });

    // ---- translucent background (nice when overlaying labels on the node) ----
    background = new formattingSettings.ToggleSwitch({
        name: "background",
        displayName: "Label background",
        value: false
    });
    backgroundColor = new formattingSettings.ColorPicker({
        name: "backgroundColor",
        displayName: "Background color",
        value: { value: "#ffffff" }
    });
    backgroundOpacity = new formattingSettings.NumUpDown({
        name: "backgroundOpacity",
        displayName: "Background opacity (%)",
        value: 60
    });

    name: string = "labels";
    displayName: string = "Data labels";
    slices = [
        this.show, this.showValue,
        this.fontFamily, this.fontSize, this.bold, this.italic, this.fontColor,
        this.position, this.offsetX, this.offsetY,
        this.wrap, this.wrapWidth,
        this.background, this.backgroundColor, this.backgroundOpacity
    ];
}

class NodesCard extends FormattingSettingsCard {
    minRadius = new formattingSettings.NumUpDown({
        name: "minRadius",
        displayName: "Min radius (px)",
        value: 6
    });
    maxRadius = new formattingSettings.NumUpDown({
        name: "maxRadius",
        displayName: "Max radius (px)",
        value: 18
    });
    innerRadiusPct = new formattingSettings.NumUpDown({
        name: "innerRadiusPct",
        displayName: "Donut hole %",
        value: 45
    });
    expandTop = new formattingSettings.ToggleSwitch({
        name: "expandTop",
        displayName: "Expand largest branch by default",
        value: true
    });
    name: string = "nodes";
    displayName: string = "Nodes";
    slices = [this.minRadius, this.maxRadius, this.innerRadiusPct, this.expandTop];
}

const SCHEME_ITEMS = [
    { value: "tableau10", displayName: "Tableau 10" },
    { value: "category10", displayName: "Category 10" },
    { value: "set2", displayName: "Set 2" },
    { value: "set3", displayName: "Set 3" },
    { value: "paired", displayName: "Paired" },
    { value: "dark2", displayName: "Dark 2" },
    { value: "pastel1", displayName: "Pastel 1" }
];

class ColorsCard extends FormattingSettingsCard {
    mode = new formattingSettings.ItemDropdown({
        name: "mode",
        displayName: "Branch colors",
        items: [
            { value: "auto", displayName: "Automatic (Tableau 10)" },
            { value: "scheme", displayName: "Color scheme" },
            { value: "custom", displayName: "Custom per branch" }
        ],
        value: { value: "auto", displayName: "Automatic (Tableau 10)" }
    });
    scheme = new formattingSettings.ItemDropdown({
        name: "scheme",
        displayName: "Scheme",
        items: SCHEME_ITEMS,
        value: { value: "tableau10", displayName: "Tableau 10" }
    });
    // Per-branch colour pickers are injected dynamically by the visual when
    // mode === "custom" (one ColorPicker per top-level node, bound by selector).
    name: string = "colors";
    displayName: string = "Branch colors";
    slices: formattingSettings.Slice[] = [this.mode, this.scheme];
}

class LinksCard extends FormattingSettingsCard {
    colorSource = new formattingSettings.ItemDropdown({
        name: "colorSource",
        displayName: "Color",
        items: [
            { value: "family", displayName: "Branch color" },
            { value: "neutral", displayName: "Neutral grey" },
            { value: "custom", displayName: "Custom color" }
        ],
        value: { value: "family", displayName: "Branch color" }
    });
    customColor = new formattingSettings.ColorPicker({
        name: "customColor",
        displayName: "Custom color",
        value: { value: "#c9ccd3" }
    });
    minWidth = new formattingSettings.NumUpDown({
        name: "minWidth",
        displayName: "Min width (px)",
        value: 1
    });
    maxWidth = new formattingSettings.NumUpDown({
        name: "maxWidth",
        displayName: "Max width (px)",
        value: 10
    });
    curved = new formattingSettings.ToggleSwitch({
        name: "curved",
        displayName: "Curved links",
        value: true
    });
    opacity = new formattingSettings.NumUpDown({
        name: "opacity",
        displayName: "Opacity (%)",
        value: 100
    });
    name: string = "links";
    displayName: string = "Links";
    slices = [this.colorSource, this.customColor, this.minWidth, this.maxWidth, this.curved, this.opacity];
}

class InteractionsCard extends FormattingSettingsCard {
    nodeClick = new formattingSettings.ItemDropdown({
        name: "nodeClick",
        displayName: "Node click action",
        items: [
            { value: "toggle", displayName: "Expand / collapse only" },
            { value: "filter", displayName: "Cross-filter only" },
            { value: "both", displayName: "Both (toggle + filter)" }
        ],
        value: { value: "toggle", displayName: "Expand / collapse only" }
    });
    name: string = "interactions";
    displayName: string = "Interactions";
    slices = [this.nodeClick];
}

export class VisualSettings extends FormattingSettingsModel {
    labels = new LabelsCard();
    nodes = new NodesCard();
    colors = new ColorsCard();
    links = new LinksCard();
    interactions = new InteractionsCard();
    cards = [this.labels, this.nodes, this.colors, this.links, this.interactions];
}

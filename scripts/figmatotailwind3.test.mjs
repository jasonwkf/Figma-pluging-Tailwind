import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { buildTailwind3Files, buildTypographyFontSizes } from "./figmatotailwind3.mjs";

test("complete config preserves literal families, named dimensions and border alias references", () => {
  const variable = (id, collectionId, name, value, resolvedType = "FLOAT") => ({ id, collectionId, name, resolvedType, valuesByMode: { m: value } });
  const ref = id => ({ type: "VARIABLE_ALIAS", id });
  const bundle = {
    collections: ["Primitives", "Size"].map((name, i) => ({ id: String(i), name, defaultModeId: "m", modes: [{ id: "m", name: "Default" }] })),
    variables: [
      variable("family", "0", "Typography/Family/noto-sans", "Noto Sans", "STRING"),
      variable("family-alias", "0", "Typography/Family/alias", ref("family"), "STRING"),
      variable("unrelated", "1", "Typography/Family/unrelated", "Other", "STRING"),
      variable("spacing", "0", "Spacing/spacing-2", 2),
      variable("zero", "0", "Spacing/spacing-0", 0),
      variable("size", "0", "Size/size-24", 24),
      variable("radius", "0", "Border/border-radius-default", 4),
      variable("width", "0", "Border/border-thick", 4),
      variable("padding", "1", "Button/button-padding-2xs", ref("spacing")),
      variable("height", "1", "Button/button-h-sm", ref("size")),
      variable("br", "1", "Button/button-br-default", ref("radius")),
      variable("bs", "1", "Container/container-bs-thick", ref("width")),
      variable("chain", "1", "Container/container-br-md", ref("br"))
    ]
  };
  const source = buildTailwind3Files(bundle)["tailwind.config.js"];
  const config = vm.runInNewContext(source.replace("export default", "globalThis.config ="));
  assert.deepEqual(Array.from(config.theme.fontFamily.sans), ["Noto Sans", "Arial", "sans-serif"]);
  for (const expression of ['"button-padding-2xs": spacing["spacing-2"]', '"button-h-sm": size["size-24"]', '"button-br-default": border["radius-default"]', '"container-br-md": border["radius-default"]', '"container-bs-thick": border["thick"]']) assert.ok(source.includes(expression), expression);
  assert.equal(config.theme.extend.spacing["spacing-0"], "0px");
  assert.equal(config.theme.extend.spacing["button-padding-2xs"], "2px");
  assert.equal(config.theme.extend.spacing["button-h-sm"], "24px");
  assert.equal(config.theme.extend.spacing["button-br-default"], undefined);
  assert.equal(config.theme.extend.borderRadius["container-br-md"], "4px");
  assert.equal(config.theme.extend.borderWidth["container-bs-thick"], "4px");
  assert.equal(config.theme.extend.borderRadius["border-radius-default"], undefined);
  assert.equal(config.theme.extend.borderWidth["border-thick"], undefined);
  bundle.variables.reverse();
  assert.equal(buildTailwind3Files(bundle)["tailwind.config.js"].replace(/^\/\/ Generated on.*\n/, ""), source.replace(/^\/\/ Generated on.*\n/, ""));
});

function configFor(variables) {
  const bundle = {
    collections: [{ id: "b", name: "Breakpoints", modes: [{ id: "mobile" }, { id: "tablet" }, { id: "desktop" }, { id: "other" }] }],
    variables
  };
  const source = buildTailwind3Files(bundle)["tailwind.config.js"];
  return vm.runInNewContext(source.replace("export default", "globalThis.config ="));
}

test("emits selected page widths as screens inside theme.extend", () => {
  const config = configFor([
    { collectionId: "b", name: "page-width", valuesByMode: { mobile: 390, tablet: 768, desktop: 1200, other: 992 } },
    { collectionId: "b", name: "page-height", valuesByMode: { mobile: 1440 } },
    { collectionId: "unrelated", name: "page-width", valuesByMode: { mobile: 1440 } }
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(config.theme.extend.screens)), { xs: "390px", md: "768px", lg: "1200px" });
  assert.equal(config.theme.screens, undefined);
  assert.ok(config.theme.extend.backgroundColor);
});

test("only emits widths present in page-width mode values", () => {
  const config = configFor([
    { collectionId: "b", name: "page-width", valuesByMode: { mobile: { kind: "number", value: 390 } } },
    { collectionId: "b", name: "page-height", valuesByMode: { tablet: 768, desktop: 1200 } }
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(config.theme.extend.screens)), { xs: "390px" });
});

function typographyFixture() {
  const primitive = (id, name, value) => ({ id, name, collectionId: "p", resolvedType: typeof value === "string" ? "STRING" : "FLOAT", valuesByMode: { p: value } });
  return {
    collections: [
      { id: "p", name: "Primitives", defaultModeId: "p", modes: [{ id: "p", name: "Default" }] },
      { id: "t", name: "Font Adjustment", defaultModeId: "standard", modes: [{ id: "standard", name: "Standard" }, { id: "large", name: "L" }] },
    ],
    variables: [
      primitive("lh-sm", "Typography/Line Height/line-height-sm", 150),
      primitive("lh-md", "Typography/Line Height/line-height-md", 180),
      primitive("regular", "Typography/Weight/font-weight-regular", "400"),
      primitive("medium", "Typography/Weight/font-weight-medium", "500"),
      primitive("light", "Typography/Weight/font-weight-light", "300"),
      primitive("ls-sm", "Typography/Letter Spacing/letter-spacing-sm", 0.5),
      primitive("ls-md", "Typography/Letter Spacing/letter-spacing-md", 1),
      primitive("ls-none", "Typography/Letter Spacing/letter-spacing-none", 0),
      { id: "body1", name: "Body 1", collectionId: "t", resolvedType: "FLOAT", valuesByMode: { standard: 18, large: 24 } },
      { id: "body2", name: "Body 2", collectionId: "t", resolvedType: "FLOAT", valuesByMode: { standard: 16, large: 22 } },
      { id: "subheader2", name: "Subheader 2", collectionId: "t", resolvedType: "FLOAT", valuesByMode: { standard: 20, large: 26 } },
    ],
  };
}

test("primitive palettes emit hex and rgba including aliases while semantic colors reference palettes", () => {
  const palettes = ["blue", "crimson", "grey", "pink", "red", "yellow"];
  const variables = palettes.map(name => ({ id: name, collectionId: "p", name: `Colour/${name}/${name}-100`, resolvedType: "COLOR", valuesByMode: { light: { r: 1, g: 0, b: 0, a: 1 }, dark: { r: 0, g: 0, b: 0 } } }));
  variables.push(
    { id: "alpha", collectionId: "p", name: "Colour/Grey/grey-black-opacity-40", resolvedType: "COLOR", valuesByMode: { light: { r: 0, g: 0, b: 0, a: 0.4 }, dark: { r: 0, g: 0, b: 0, a: 0 } } },
    { id: "alias", collectionId: "p", name: "Colour/Blue/blue-200", resolvedType: "COLOR", valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "blue" }, dark: { type: "VARIABLE_ALIAS", id: "blue" } } },
    { id: "semantic", collectionId: "c", name: "Text/text-primary", resolvedType: "COLOR", valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "grey" } } }
  );
  const bundle = { collections: [
    { id: "p", name: "Primitives", defaultModeId: "dark", modes: [{ id: "dark", name: "Dark" }, { id: "light", name: "Light" }] },
    { id: "c", name: "Colours", defaultModeId: "light", modes: [{ id: "light", name: "Light" }] }
  ], variables };
  variables.push(
    { id: "overlay", collectionId: "c", name: "Control/control-overlay", resolvedType: "COLOR", valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "alpha" } } },
    { id: "bg", collectionId: "c", name: "Background/background-primary", resolvedType: "COLOR", valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "grey" } } },
    { id: "custom", collectionId: "c", name: "Logo/logo-custom", resolvedType: "COLOR", valuesByMode: { light: { r: 0.2, g: 0.4, b: 0.6 } } }
  );
  variables.push({ id: "bg-overlay", collectionId: "c", name: "Background/background-overlay", resolvedType: "COLOR", valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "alpha" } } });
  const source = buildTailwind3Files(bundle)["tailwind.config.js"];
  const config = vm.runInNewContext(source.replace("export default", "globalThis.config ="));
  assert.equal(config.theme.extend.backgroundColor.overlay, "rgba(0, 0, 0, 0.4)");
  assert.ok(source.includes('overlay: colors.grey["black-opacity-40"]'));
  assert.equal(config.theme.extend.colors["background-overlay"], undefined);
  assert.ok(source.includes('"control-overlay": colors.grey["black-opacity-40"]'));
  assert.equal(config.theme.extend.colors["control-overlay"], "rgba(0, 0, 0, 0.4)");
  assert.equal(config.theme.extend.colors["logo-custom"], "#336699");
  assert.equal(config.theme.extend.backgroundColor.primary, "#ff0000");
  assert.ok(source.includes('primary: colors.grey[100]'));
  assert.ok(!source.includes('var(--color-background-primary)'));
  assert.equal(config.theme.colors, undefined);
  for (const name of palettes) assert.equal(config.theme.extend.colors[name], undefined);
  const palette = vm.runInNewContext(source.replace("export default", "globalThis.config =") + "\ncolors;");
  for (const name of palettes) assert.equal(palette[name][100], "#ff0000");
  assert.equal(palette.blue[200], "#ff0000");
  assert.equal(palette.grey["black-opacity-40"], "rgba(0, 0, 0, 0.4)");
  assert.equal(config.theme.extend.colors.primary, "#ff0000");
  assert.equal(config.theme.extend.colors["text-primary"], undefined);
  assert.ok(source.includes('primary: colors.grey[100]'));
  variables.find(v => v.id === "alpha").valuesByMode.light.a = 0;
  const transparent = vm.runInNewContext(buildTailwind3Files(bundle)["tailwind.config.js"].replace("export default", "globalThis.config ="));
  assert.equal(transparent.theme.extend.colors["control-overlay"], "rgba(0, 0, 0, 0)");
});

function compileTypography(bundle) {
  const warnings = [];
  const source = buildTailwind3Files(bundle, { onWarning: w => warnings.push(w) })["tailwind.config.js"];
  const config = vm.runInNewContext(source.replace("export default", "globalThis.config ="));
  const fontSize = buildTypographyFontSizes(bundle, { onWarning: w => warnings.push(w) });
  return { fontSize: JSON.parse(JSON.stringify(fontSize)), warnings, source, config };
}

test("Language card headline omits the Foundation prefix and resolves its semantic alias", () => {
  const bundle = {
    collections: [
      { id: "p", name: "Primitives", defaultModeId: "p", modes: [{ id: "p", name: "Default" }] },
      { id: "c", name: "Colours", defaultModeId: "light", modes: [{ id: "light", name: "Light" }] },
      { id: "l", name: "Language", defaultModeId: "zh", modes: [{ id: "zh", name: "Chinese" }, { id: "en", name: "English" }] }
    ],
    variables: [
      { id: "grey", collectionId: "p", name: "Colour/Grey/grey-500", resolvedType: "COLOR", valuesByMode: { p: { r: 0, g: 0, b: 0 } } },
      { id: "link", collectionId: "c", name: "Link/link-headline-default", resolvedType: "COLOR", valuesByMode: { light: { type: "VARIABLE_ALIAS", id: "grey" } } },
      { id: "headline", collectionId: "l", name: "Foundation/Card Headline", resolvedType: "COLOR", valuesByMode: { zh: { type: "VARIABLE_ALIAS", id: "link" }, en: { type: "VARIABLE_ALIAS", id: "grey" } } }
    ]
  };
  const { source, config } = compileTypography(bundle);
  assert.ok(source.includes('"card-headline": colors.grey[500]'));
  assert.equal(config.theme.extend.colors["card-headline"], "#000000");
  assert.equal(config.theme.extend.colors["foundation-card-headline"], undefined);
  assert.ok(!source.includes("var(--color-foundation-card-headline)"));
});

test("v3 config emits typography composites", () => {
  const { fontSize, warnings, config } = compileTypography(typographyFixture());
  assert.deepEqual(fontSize.body1, ["18px", { lineHeight: "150%", fontWeight: "400", letterSpacing: "0.5px" }]);
  assert.deepEqual(fontSize.body2, ["16px", { lineHeight: "150%", fontWeight: "400", letterSpacing: "0px" }]);
  assert.deepEqual(fontSize.subheader2, ["20px", { lineHeight: "180%", fontWeight: "500", letterSpacing: "0.5px" }]);
  assert.deepEqual(JSON.parse(JSON.stringify(config.theme.extend.fontSize)), fontSize);
  assert.equal(config.darkMode, "class");
  assert.equal(config.plugins.length, 1);
  assert.ok(config.theme.extend.backgroundColor);
  assert.ok(warnings.some(w => w.code === "TYPOGRAPHY_MODE_SCOPE"));
});

test("typography resolves aliases using mode names and selects Light over default", () => {
  const b = typographyFixture();
  b.collections[1].modes = [{ id: "standard", name: "Default" }, { id: "large", name: "Light" }];
  b.collections[0].modes.push({ id: "p-light", name: "Light" });
  for (const v of b.variables.filter(v => v.collectionId === "p")) v.valuesByMode["p-light"] = v.valuesByMode.p;
  b.variables.find(v => v.id === "ls-sm").valuesByMode["p-light"] = 0.75;
  b.variables.push({ id: "size", name: "Size/size-18", collectionId: "p", resolvedType: "FLOAT", valuesByMode: { p: 18, "p-light": 20 } });
  b.variables.find(v => v.id === "body1").valuesByMode.large = { type: "VARIABLE_ALIAS", id: "size" };
  assert.deepEqual(compileTypography(b).fontSize.body1, ["20px", { lineHeight: "150%", fontWeight: "400", letterSpacing: "0.75px" }]);
});

test("missing primitives and unsupported values omit styles without symbolic CSS fallbacks", () => {
  const b = typographyFixture();
  b.variables = b.variables.filter(v => v.id !== "regular");
  const { fontSize, warnings, source } = compileTypography(b);
  assert.equal(fontSize.body1, undefined);
  assert.ok(fontSize.subheader2);
  assert.ok(warnings.some(w => w.code === "INCOMPLETE_TYPOGRAPHY_GROUP" && w.variableId === "body1"));
  assert.doesNotMatch(source, /font-weight-regularpx/);
  const invalid = typographyFixture();
  invalid.variables.find(v => v.id === "lh-sm").valuesByMode.p = "150";
  assert.equal(compileTypography(invalid).fontSize.body1, undefined);
  assert.ok(compileTypography(invalid).warnings.some(w => w.code === "UNSUPPORTED_TYPE"));
});

test("typography reports missing targets, cycles, mismatched types and missing non-default modes", () => {
  for (const [id, value, code] of [
    ["absent", null, "UNRESOLVED_ALIAS"],
    ["body1", null, "CIRCULAR_ALIAS"],
    ["regular", null, "UNSUPPORTED_TYPE"],
  ]) {
    const b = typographyFixture();
    b.variables.find(v => v.id === "body1").valuesByMode.standard = { type: "VARIABLE_ALIAS", id };
    const output = compileTypography(b);
    assert.equal(output.fontSize.body1, undefined);
    assert.ok(output.warnings.some(w => w.code === code));
  }
  const b = typographyFixture();
  delete b.variables.find(v => v.id === "body1").valuesByMode.large;
  const result = compileTypography(b);
  assert.ok(result.fontSize.body1);
  assert.ok(result.warnings.some(w => w.code === "MISSING_MODE_VALUE" && w.modeId === "large"));
});

test("typography name collisions get stable suffixes and output is deterministic", () => {
  const b = typographyFixture();
  b.variables.push({ ...b.variables.find(v => v.id === "body1"), id: "duplicate", name: "Body-1" });
  const first = compileTypography(b);
  b.variables.reverse();
  const second = compileTypography(b);
  assert.deepEqual(second.fontSize, first.fontSize);
  assert.deepEqual(Object.keys(first.fontSize).filter(k => k.startsWith("body1")), ["body1", "body1-duplicate"]);
  assert.ok(first.warnings.some(w => w.code === "NAME_COLLISION"));
});

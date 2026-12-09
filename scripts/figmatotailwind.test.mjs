import assert from "node:assert/strict";
import test from "node:test";
import { buildBreakpointFiles, buildTailwindFiles } from "./figmatotailwind.mjs";

test("index imports every generated stylesheet once with relative paths in stable order", () => {
  const bundle = { collections: [], variables: [] };
  const files = buildTailwindFiles(bundle);
  const index = files["tailwind4/index.css"];
  const imports = [...index.matchAll(/@import "(.+)";/g)].map((match) => match[1]);
  assert.deepEqual(imports, ["./base.css", "./breakpoint.css", "./colour-token.css", "./typography.css", "./size.css"]);
  assert.deepEqual(
    imports.map((fileName) => `tailwind4/${fileName.slice(2)}`).sort(),
    Object.keys(files).filter((fileName) => fileName.endsWith(".css") && fileName !== "tailwind4/index.css").sort()
  );
  assert.equal(buildTailwindFiles(bundle)["tailwind4/index.css"], index);
});

function sizeFixture() {
  const collection = (id, name) => ({ id, name, normalizedName: name.toLowerCase(), defaultModeId: `${id}-default`, modes: [{ id: `${id}-default`, name: "Default", normalizedName: "default" }] });
  const variable = (id, collectionId, name, value) => ({ id, key: id, collectionId, name, resolvedType: "FLOAT", valuesByMode: { [`${collectionId}-default`]: value } });
  return {
    collections: [collection("p", "Primitives"), collection("s", "Size")],
    variables: [
      variable("p1", "p", "Spacing/spacing-4", 4),
      variable("s1", "s", "Button/button-padding-2xs", { type: "VARIABLE_ALIAS", id: "p1" }),
      variable("s2", "s", "Button/button-padding-xs", { type: "VARIABLE_ALIAS", id: "s1" }),
      variable("s3", "s", "Container/container-gap-0.5", 0.5),
      variable("s4", "s", "Icon/icon-zero", 0)
    ]
  };
}

test("base defines a 1px spacing unit once, alongside primitive spacing tokens", () => {
  for (const bundle of [{ collections: [], variables: [] }, sizeFixture()]) {
    const css = buildTailwindFiles(bundle)["tailwind4/base.css"];
    assert.match(css, /@theme \{\n  --spacing: 1px;/);
    assert.equal([...css.matchAll(/--spacing\s*:/g)].length, 1);
    if (bundle.variables.length) assert.match(css, /--spacing-4: 4px;/);
  }
});

test("base adds leading and tracking aliases while preserving typography primitives and units", () => {
  const bundle = sizeFixture();
  bundle.variables.push(
    { id: "line", collectionId: "p", name: "Typography/Line Height/line-height-md", resolvedType: "FLOAT", valuesByMode: { "p-default": 150 } },
    { id: "line-alias", collectionId: "p", name: "Typography/Line Height/line-height-lg", resolvedType: "FLOAT", valuesByMode: { "p-default": { type: "VARIABLE_ALIAS", id: "line" } } },
    { id: "letter", collectionId: "p", name: "Typography/Letter Spacing/letter-spacing-sm", resolvedType: "FLOAT", valuesByMode: { "p-default": 0.5 } },
    { id: "zero", collectionId: "p", name: "Typography/Letter Spacing/letter-spacing-none", resolvedType: "FLOAT", valuesByMode: { "p-default": 0 } },
    { id: "missing", collectionId: "p", name: "Typography/Line Height/line-height-missing", resolvedType: "FLOAT", valuesByMode: {} }
  );
  const css = buildTailwindFiles(bundle)["tailwind4/base.css"];
  assert.match(css, /--line-height-md: 150%;\n  --leading-md: var\(--line-height-md\);/);
  assert.match(css, /--line-height-lg: var\(--line-height-md\);\n  --leading-lg: var\(--line-height-lg\);/);
  assert.match(css, /--letter-spacing-sm: 0.5px;\n  --tracking-sm: var\(--letter-spacing-sm\);/);
  assert.match(css, /--letter-spacing-none: 0;\n  --tracking-none: var\(--letter-spacing-none\);/);
  assert.doesNotMatch(css, /--leading-missing|--line-height-missing/);
  assert.equal([...css.matchAll(/--leading-md:/g)].length, 1);
  assert.equal(buildTailwindFiles({ ...bundle, variables: [...bundle.variables].reverse() })["tailwind4/base.css"], css);
});

test("base uses radius names for border-radius primitives and updates aliases", () => {
  const bundle = sizeFixture();
  bundle.variables[0].name = "Border/border-radius-default";
  bundle.variables[0].valuesByMode["p-default"] = 4;
  bundle.variables.push(
    { id: "round", collectionId: "p", name: "Border/border-radius-round", resolvedType: "FLOAT", valuesByMode: { "p-default": { type: "VARIABLE_ALIAS", id: "p1" } } },
    { id: "thin", collectionId: "p", name: "Border/border-thin", resolvedType: "FLOAT", valuesByMode: { "p-default": 1 } }
  );
  const files = buildTailwindFiles(bundle);
  assert.match(files["tailwind4/base.css"], /--radius-default: 4px;/);
  assert.match(files["tailwind4/base.css"], /--radius-round: var\(--radius-default\);/);
  assert.match(files["tailwind4/base.css"], /--border-width-thin: 1px;/);
  assert.match(files["tailwind4/size.css"], /--spacing-button-padding-2xs: var\(--radius-default\);/);
  for (const [name, contents] of Object.entries(files)) {
    if (name.endsWith(".css")) assert.doesNotMatch(contents, /--border-radius-/);
  }
});

test("Size button border radii reference the radius primitives emitted in base", () => {
  const bundle = sizeFixture();
  bundle.variables[0].name = "Border/border-radius-default";
  bundle.variables[1].name = "Button/button-br-default";
  bundle.variables[2].name = "Button/button-br-round";
  bundle.variables[2].valuesByMode["s-default"] = { type: "VARIABLE_ALIAS", id: "round" };
  bundle.variables.push({ id: "round", collectionId: "p", name: "Border/border-radius-round", resolvedType: "FLOAT", valuesByMode: { "p-default": 100 } });
  const files = buildTailwindFiles(bundle);
  assert.match(files["tailwind4/size.css"], /--radius-button-br-default: var\(--radius-default\);/);
  assert.match(files["tailwind4/size.css"], /--radius-button-br-round: var\(--radius-round\);/);
  assert.doesNotMatch(files["tailwind4/size.css"], /--spacing-button-br-/);
  assert.match(files["tailwind4/base.css"], /--radius-default: 4px;/);
  assert.match(files["tailwind4/base.css"], /--radius-round: 100px;/);
});

test("Size aliases use radius names for any component br path", () => {
  const bundle = sizeFixture();
  bundle.variables[1].name = "Container/container-br-md";
  const css = buildTailwindFiles(bundle)["tailwind4/size.css"];
  assert.match(css, /--radius-container-br-md: var\(--spacing-4\);/);
  assert.match(css, /--spacing-button-padding-xs: var\(--radius-container-br-md\);/);
  assert.match(css, /--spacing-container-gap-0-5: 0.5px;/);
});

test("base uses border-width names for non-radius border primitives and their aliases", () => {
  const bundle = sizeFixture();
  bundle.variables[0].name = "Border/border-thin";
  bundle.variables[0].valuesByMode["p-default"] = 1;
  bundle.variables[1].name = "Button/button-bs";
  bundle.variables.push(
    { id: "thick", collectionId: "p", name: "Border/border-thick", resolvedType: "FLOAT", valuesByMode: { "p-default": 4 } },
    { id: "alias", collectionId: "p", name: "Border/border-width-default", resolvedType: "FLOAT", valuesByMode: { "p-default": { type: "VARIABLE_ALIAS", id: "p1" } } }
  );
  const files = buildTailwindFiles(bundle);
  assert.match(files["tailwind4/base.css"], /--border-width-thin: 1px;/);
  assert.match(files["tailwind4/base.css"], /--border-width-thick: 4px;/);
  assert.match(files["tailwind4/base.css"], /--border-width-default: var\(--border-width-thin\);/);
  assert.match(files["tailwind4/size.css"], /--border-width-button-bs: var\(--border-width-thin\);/);
  assert.doesNotMatch(files["tailwind4/base.css"], /--border-width-width-|--border-(?:thin|thick)\b/);
});

test("Size bs names use border-width, including terminal bs and Size alias targets", () => {
  const bundle = sizeFixture();
  bundle.variables[0].name = "Border/border-thin";
  bundle.variables[0].valuesByMode["p-default"] = 1;
  bundle.variables[1].name = "Button/button-bs";
  bundle.variables[2].name = "Container/container-bs-thin";
  const css = buildTailwindFiles(bundle)["tailwind4/size.css"];
  assert.match(css, /--border-width-button-bs: var\(--border-width-thin\);/);
  assert.match(css, /--border-width-container-bs-thin: var\(--border-width-button-bs\);/);
  assert.match(css, /--spacing-container-gap-0-5: 0.5px;/);
  assert.doesNotMatch(css, /--spacing-(?:button-bs|container-bs-thin)/);
});

test("Size emits normalized spacing names, primitive/local references, decimals and zero", () => {
  const bundle = sizeFixture();
  const original = structuredClone(bundle);
  const files = buildTailwindFiles(bundle);
  const css = files["tailwind4/size.css"];
  assert.match(css, /@theme \{/);
  assert.match(css, /--spacing-button-padding-2xs: var\(--spacing-4\);/);
  assert.match(css, /--spacing-button-padding-xs: var\(--spacing-button-padding-2xs\);/);
  assert.match(css, /--spacing-container-gap-0-5: 0.5px;/);
  assert.match(css, /--spacing-icon-zero: 0;/);
  assert.doesNotMatch(css, /--spacing-spacing-|button-button/);
  assert.doesNotMatch(css, /--spacing-4:/);
  assert.deepEqual(bundle, original);
  assert.equal(buildTailwindFiles({ ...bundle, variables: [...bundle.variables].reverse() })["tailwind4/size.css"], css);
});

test("Size preserves its modes and resolves foreign modes by name with default fallback", () => {
  const bundle = sizeFixture();
  bundle.collections[0].modes.push({ id: "p-large", name: "Large" });
  bundle.variables[0].valuesByMode["p-large"] = 8;
  bundle.collections[1].modes.push({ id: "s-large", name: "Large", normalizedName: "large" }, { id: "s-small", name: "Small", normalizedName: "small" });
  for (const variable of bundle.variables.slice(1)) {
    variable.valuesByMode["s-large"] = variable.valuesByMode["s-default"];
    variable.valuesByMode["s-small"] = variable.valuesByMode["s-default"];
  }
  const css = buildTailwindFiles(bundle)["tailwind4/size.css"];
  assert.match(css, /\[data-size-mode="large"\] \{\n  --spacing-button-padding-2xs: 8px;/);
  assert.match(css, /\[data-size-mode="small"\] \{\n  --spacing-button-padding-2xs: var\(--spacing-4\);/);
});

test("Size collision suffixes stay unique and primitive references match emitted definitions", () => {
  const bundle = sizeFixture();
  bundle.variables[1].name = "Spacing/spacing-4";
  bundle.variables[2].name = "spacing-4";
  bundle.variables[3].name = "spacing 4";
  for (const variable of bundle.variables.slice(1, 4)) variable.key = "shared-key-prefix-123456";
  const files = buildTailwindFiles(bundle);
  const css = files["tailwind4/size.css"];
  const names = [...css.matchAll(/\s+(--[\w-]+):/g)].map(match => match[1]);
  assert.equal(new Set(names).size, names.length);
  const definitions = new Set([...Object.values(files).filter(file => file.includes("@theme")).join("\n").matchAll(/\s+(--[\w-]+):/g)].map(match => match[1]));
  for (const [, name] of css.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(definitions.has(name), name);
});

test("Size rejects missing values, unresolved aliases, cycles and incompatible types", () => {
  for (const [code, mutate] of [
    ["MISSING_MODE_VALUE", b => { delete b.variables[1].valuesByMode["s-default"]; }],
    ["UNRESOLVED_ALIAS", b => { b.variables[1].valuesByMode["s-default"].id = "missing"; }],
    ["CIRCULAR_ALIAS", b => { b.variables[1].valuesByMode["s-default"].id = "s2"; }],
    ["UNSUPPORTED_TYPE", b => { b.variables[0].resolvedType = "STRING"; }],
    ["UNSUPPORTED_TYPE", b => { b.variables[3].valuesByMode["s-default"] = NaN; }]
  ]) {
    const bundle = sizeFixture(); mutate(bundle);
    assert.throws(() => buildTailwindFiles(bundle), new RegExp(code));
  }
});

test("breakpoints use page widths across modes and ignore other sizes", () => {
  const bundle = {
    collections: [
      { id: "breakpoints", name: "Breakpoints", modes: [{ id: "mobile" }, { id: "tablet" }, { id: "desktop" }, { id: "other" }] },
      { id: "size", name: "Size", modes: [{ id: "mobile" }] }
    ],
    variables: [
      { collectionId: "breakpoints", name: "page-width", valuesByMode: { mobile: 390, tablet: 768, desktop: 1200, other: 992 } },
      { collectionId: "breakpoints", name: "page-height", valuesByMode: { mobile: 1440 } },
      { collectionId: "size", name: "page-width", valuesByMode: { mobile: 1440 } }
    ]
  };
  assert.deepEqual(buildBreakpointFiles(bundle), {
    "tailwind4/breakpoint.css": "@theme {\n  --breakpoint-xs: 390px;\n  --breakpoint-md: 768px;\n  --breakpoint-lg: 1200px;\n}\n"
  });
});

test("missing widths are not invented from mode labels or other variables", () => {
  const bundle = {
    collections: [{ id: "b", name: "Breakpoints", modes: [{ id: "390" }, { id: "768" }] }],
    variables: [
      { collectionId: "b", name: "page-width", valuesByMode: { "390": 390 } },
      { collectionId: "b", name: "page-height", valuesByMode: { "768": 768 } }
    ]
  };
  assert.equal(buildBreakpointFiles(bundle)["tailwind4/breakpoint.css"], "@theme {\n  --breakpoint-xs: 390px;\n}\n");
});

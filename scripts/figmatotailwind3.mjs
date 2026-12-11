#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const kebab = (value) => String(value).trim().replace(/([a-z0-9])([A-Z])/g, "$1-$2")
  .replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();

function tokenParts(name) {
  const result = [];
  for (const part of String(name).split("/").map(kebab).filter(Boolean)) {
    const previous = result.at(-1);
    if (part === previous) continue;
    if (previous && part.startsWith(`${previous}-`)) result[result.length - 1] = part;
    else result.push(part);
  }
  return result;
}

function tokenName(variable) {
  const parts = tokenParts(variable.name);
  if (variable.resolvedType === "COLOR") {
    if (/^(colour|colours|color|colors)$/.test(parts[0])) parts.shift();
    return `--color-${parts.join("-") || "unnamed"}`;
  }
  const rawParts = String(variable.name).split("/").map(kebab).filter(Boolean);
  const familyCategory = rawParts[0] === "typography" ? rawParts[1] : rawParts[0];
  if (!["family", "font-family", "font"].includes(familyCategory)) return null;
  if (parts[0] === "typography") parts.shift();
  if (/^(family|font-family|font)-/.test(parts[0])) {
    return `--family-${parts.join("-").replace(/^(family|font-family|font)-/, "")}`;
  }
  if (["family", "font-family", "font"].includes(parts[0])) {
    return `--family-${parts.slice(1).join("-") || "unnamed"}`;
  }
  return null;
}

function aliasId(value) {
  return value?.type === "VARIABLE_ALIAS" ? value.id : value?.kind === "alias" ? value.aliasTo?.id : null;
}

class CodeReference {
  constructor(expression) { this.expression = expression; }
}

function toJsLiteral(value, depth = 0) {
  if (value instanceof CodeReference) return value.expression;
  const indent = "  ".repeat(depth);
  const childIndent = `${indent}  `;
  if (typeof value === "function") return value.toString();
  if (Array.isArray(value)) {
    return value.length ? `[\n${value.map(item => `${childIndent}${toJsLiteral(item, depth + 1)},`).join("\n")}\n${indent}]` : "[]";
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value).map(([key, item]) => {
      const safeKey = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)
        || (/^(0|[1-9]\d*)$/.test(key) && Number.isSafeInteger(Number(key)));
      // __proto__ must be computed to remain an own property in an object literal.
      const jsKey = key === "__proto__" ? `[${JSON.stringify(key)}]` : safeKey ? key : JSON.stringify(key);
      return `${childIndent}${jsKey}: ${toJsLiteral(item, depth + 1)},`;
    });
    return entries.length ? `{\n${entries.join("\n")}\n${indent}}` : "{}";
  }
  return JSON.stringify(value);
}

function literalCss(variable, value) {
  if (value?.kind === "color" || value?.kind === "string") value = value.value;
  if (variable.resolvedType === "COLOR") {
    if (!value || ![value.r, value.g, value.b, value.a ?? 1].every(n => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1)) return null;
    const rgb = [value.r, value.g, value.b].map(n => Math.round(n * 255));
    const alpha = value.a ?? 1;
    return alpha === 1 ? `#${rgb.map(n => n.toString(16).padStart(2, "0")).join("")}`
      : `rgb(${rgb.join(" ")} / ${Math.round(alpha * 1000) / 1000})`;
  }
  // A CSS string safely quotes family names including whitespace and punctuation.
  if (typeof value === "string" && value.trim()) {
    return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\n\r\f]/g, c => `\\${c.charCodeAt(0).toString(16)} `)}"`;
  }
  return null;
}

function buildBreakpointScreens(bundle) {
  const widths = new Set();
  for (const collection of bundle.collections) {
    if (kebab(collection.name) !== "breakpoints") continue;
    for (const variable of bundle.variables) {
      if (variable.collectionId !== collection.id || tokenParts(variable.name).at(-1) !== "page-width") continue;
      for (const mode of collection.modes) {
        const raw = variable.valuesByMode?.[mode.id];
        const value = raw?.kind === "number" ? raw.value : raw;
        if (typeof value === "number" && Number.isFinite(value)) widths.add(value);
      }
    }
  }
  return Object.fromEntries([[390, "xs"], [768, "md"], [1200, "lg"]]
    .filter(([width]) => widths.has(width))
    .map(([width, name]) => [name, `${width}px`]));
}

/** Build literal composite font sizes for the selected Font Adjustment mode. */
function buildTypographyFontSizes(bundle, { onWarning = () => {} } = {}) {
  const fontCollections = bundle.collections.filter(c => kebab(c.name) === "font-adjustment");
  const result = Object.create(null);
  if (!fontCollections.length) return result;
  const collection = fontCollections[0];
  const warn = (code, message, variable = {}, modeId) => onWarning({
    code, message, variableId: variable.id, collectionId: variable.collectionId || collection.id,
    ...(modeId ? { modeId } : {}),
  });
  const primitiveCollections = bundle.collections.filter(c => kebab(c.name) === "primitives");
  if (fontCollections.length !== 1 || primitiveCollections.length !== 1) {
    warn(fontCollections.length !== 1 || primitiveCollections.length > 1 ? "AMBIGUOUS_CATEGORY" : "MISSING_COLLECTION",
      "Typography needs one Font Adjustment collection and one Primitives collection");
    return result;
  }
  const collections = new Map(bundle.collections.map(c => [c.id, c]));
  const byId = new Map(bundle.variables.map(v => [v.id, v]));
  const primitives = bundle.variables.filter(v => v.collectionId === primitiveCollections[0].id);
  const selectedMode = c => c.modes.find(m => kebab(m.name) === "light")?.id || c.defaultModeId;
  const styles = {
    body: ["line-height-sm", "font-weight-regular", "letter-spacing-sm"],
    button: ["line-height-sm", "font-weight-medium", "letter-spacing-md"],
    display: ["line-height-sm", "font-weight-medium", "letter-spacing-none"],
    header: ["line-height-sm", "font-weight-medium", "letter-spacing-none"],
    label: ["line-height-sm", "font-weight-regular", "letter-spacing-none"],
    subheader: ["line-height-sm", "font-weight-medium", "letter-spacing-sm"],
  };
  // V3 uses small line height for Body 1; v4's mapping remains independent.
  const overrides = {
    body2: ["line-height-sm", "font-weight-regular", "letter-spacing-none"],
    button2: ["line-height-sm", "font-weight-regular", "letter-spacing-md"],
    button3: ["line-height-sm", "font-weight-medium", "letter-spacing-none"],
    button4: ["line-height-sm", "font-weight-medium", "letter-spacing-md"],
    header3: ["line-height-sm", "font-weight-regular", "letter-spacing-none"],
    label1: ["line-height-sm", "font-weight-medium", "letter-spacing-md"],
    label3: ["line-height-sm", "font-weight-medium", "letter-spacing-none"],
    label5: ["line-height-sm", "font-weight-medium", "letter-spacing-none"],
    label7: ["line-height-sm", "font-weight-medium", "letter-spacing-md"],
    label8: ["line-height-sm", "font-weight-regular", "letter-spacing-md"],
    label9: ["line-height-sm", "font-weight-medium", "letter-spacing-none"],
    subheader1: ["line-height-sm", "font-weight-light", "letter-spacing-none"],
    subheader2: ["line-height-md", "font-weight-medium", "letter-spacing-sm"],
    subheader3: ["line-height-sm", "font-weight-medium", "letter-spacing-sm"],
  };
  function resolve(variable, modeId, seen = new Set()) {
    const state = `${variable.id}@${modeId}`;
    if (seen.has(state)) { warn("CIRCULAR_ALIAS", "Typography alias cycle", variable, modeId); return null; }
    const value = variable.valuesByMode?.[modeId];
    if (value === undefined) { warn("MISSING_MODE_VALUE", "Missing typography mode value", variable, modeId); return null; }
    const targetId = aliasId(value);
    if (!targetId) return value;
    const target = byId.get(targetId);
    const tc = target && collections.get(target.collectionId);
    if (!target || !tc) { warn("UNRESOLVED_ALIAS", `Missing typography target: ${targetId}`, variable, modeId); return null; }
    if (target.resolvedType !== variable.resolvedType) { warn("UNSUPPORTED_TYPE", "Typography alias type mismatch", variable, modeId); return null; }
    const sc = collections.get(variable.collectionId);
    const sourceMode = sc?.modes.find(m => m.id === modeId);
    const tm = sc?.id === tc.id ? modeId : tc.modes.find(m => kebab(m.name) === kebab(sourceMode?.name || ""))?.id || selectedMode(tc);
    return resolve(target, tm, new Set([...seen, state]));
  }
  function primitiveValue(name, mode, style) {
    const matches = primitives.filter(v => tokenParts(v.name).at(-1) === name);
    if (matches.length !== 1) {
      warn("INCOMPLETE_TYPOGRAPHY_GROUP", `${style.name}: expected one primitive ${name}, found ${matches.length}`, style, mode.id);
      return null;
    }
    const v = matches[0], c = collections.get(v.collectionId);
    const modeId = c.modes.find(m => kebab(m.name) === kebab(mode.name || ""))?.id || selectedMode(c);
    const raw = resolve(v, modeId);
    if (raw === null) return null;
    const weight = name.startsWith("font-weight-");
    if ((!weight && v.resolvedType !== "FLOAT") || (weight && !["FLOAT", "STRING"].includes(v.resolvedType)) ||
      (typeof raw !== "number" && !(weight && typeof raw === "string" && /^\d+(\.\d+)?$/.test(raw))) || !Number.isFinite(Number(raw))) {
      warn("UNSUPPORTED_TYPE", `${style.name}: invalid primitive ${name}`, v, modeId);
      return null;
    }
    return Number(raw);
  }
  const variables = bundle.variables.filter(v => v.collectionId === collection.id)
    .sort((a, b) => compare(a.name, b.name) || compare(a.id, b.id));
  for (const variable of variables) {
    const base = tokenParts(variable.name).join("-").replace(/-(?=\d)/g, "");
    const family = base.replace(/[0-9].*$/, "").replace(/-$/, "");
    const mapping = overrides[base] || styles[family];
    if (!mapping || !base) { warn("INCOMPLETE_TYPOGRAPHY_GROUP", `No typography mapping for ${variable.name}`, variable); continue; }
    let entry;
    for (const mode of collection.modes) {
      const size = resolve(variable, mode.id);
      const [lineHeight, fontWeight, letterSpacing] = mapping.map(name => primitiveValue(name, mode, variable));
      if (size === null || [lineHeight, fontWeight, letterSpacing].includes(null)) continue;
      if (variable.resolvedType !== "FLOAT" || typeof size !== "number" || !Number.isFinite(size) || size <= 0 || lineHeight < 0 || fontWeight <= 0) {
        warn("UNSUPPORTED_TYPE", `Invalid composite typography for ${variable.name}`, variable, mode.id); continue;
      }
      if (mode.id === selectedMode(collection)) entry = [`${size}px`, {
        lineHeight: `${lineHeight}%`, fontWeight: String(fontWeight), letterSpacing: `${letterSpacing}px`,
      }];
    }
    if (!entry) continue;
    let name = base;
    if (Object.hasOwn(result, name)) {
      const suffix = kebab(variable.key || variable.id) || "duplicate";
      name = `${base}-${suffix}`;
      let count = 2;
      while (Object.hasOwn(result, name)) name = `${base}-${suffix}-${count++}`;
      warn("NAME_COLLISION", `Renamed typography ${base} to ${name}`, variable);
    }
    result[name] = entry;
  }
  if (collection.modes.length > 1 && Object.keys(result).length) warn("TYPOGRAPHY_MODE_SCOPE",
    `Typography emits literal values from mode ${selectedMode(collection)} only; other Font Adjustment modes remain in the source JSON and do not switch at runtime`);
  return result;
}

/** Compile named dimensions and route semantic Size aliases to their theme sections. */
function buildDimensions(bundle, { onWarning = () => {} } = {}) {
  const collections = new Map(bundle.collections.map(c => [c.id, c]));
  const byId = new Map(bundle.variables.map(v => [v.id, v]));
  const selectedMode = c => c.modes.find(m => kebab(m.name) === "light")?.id || c.defaultModeId;
  const spacing = Object.create(null), size = Object.create(null), border = Object.create(null);
  const collectionSize = Object.create(null), borderRadius = Object.create(null), borderWidth = Object.create(null);
  const primitiveEntries = new Map();
  const warn = (code, variable, modeId) => onWarning({ code, message: `${code}: ${variable.name}`, variableId: variable.id, collectionId: variable.collectionId, modeId });
  function resolve(variable, modeId, seen = new Set()) {
    const state = `${variable.id}@${modeId}`;
    if (seen.has(state)) { warn("CIRCULAR_ALIAS", variable, modeId); return null; }
    if (variable.resolvedType !== "FLOAT") { warn("UNSUPPORTED_TYPE", variable, modeId); return null; }
    const raw = variable.valuesByMode?.[modeId];
    if (raw === undefined) { warn("MISSING_MODE_VALUE", variable, modeId); return null; }
    const id = aliasId(raw);
    if (id) {
      const target = byId.get(id), tc = target && collections.get(target.collectionId);
      if (!target || !tc) { warn("UNRESOLVED_ALIAS", variable, modeId); return null; }
      const sc = collections.get(variable.collectionId), mode = sc.modes.find(m => m.id === modeId);
      const tm = tc.id === sc.id ? modeId : tc.modes.find(m => kebab(m.name) === kebab(mode?.name || ""))?.id || selectedMode(tc);
      const resolved = resolve(target, tm, new Set([...seen, state]));
      return resolved && { ...resolved, target: resolved.target || target };
    }
    const value = raw?.kind === "number" ? raw.value : raw;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) { warn("UNSUPPORTED_TYPE", variable, modeId); return null; }
    return { value: `${value}px`, target: variable };
  }
  function put(object, base, value, variable) {
    let key = base;
    if (Object.hasOwn(object, key)) {
      const suffix = kebab(variable.key || variable.id) || "duplicate";
      key = `${base}-${suffix}`;
      let n = 2;
      while (Object.hasOwn(object, key)) key = `${base}-${suffix}-${n++}`;
      warn("NAME_COLLISION", variable);
    }
    object[key] = value;
    return key;
  }
  const variables = [...bundle.variables].sort((a, b) => compare(a.name, b.name) || compare(a.id, b.id));
  const values = new Map();
  for (const variable of variables) {
    const c = collections.get(variable.collectionId);
    if (!c) continue;
    const category = kebab(String(variable.name).split("/")[0]);
    if (!(kebab(c.name) === "size" || (kebab(c.name) === "primitives" && ["spacing", "size", "border"].includes(category)))) continue;
    for (const mode of c.modes) {
      const result = resolve(variable, mode.id);
      if (mode.id === selectedMode(c) && result) values.set(variable.id, result);
    }
  }
  for (const variable of variables) {
    const c = collections.get(variable.collectionId), resolved = values.get(variable.id);
    if (!resolved || kebab(c.name) !== "primitives") continue;
    const category = kebab(String(variable.name).split("/")[0]);
    const object = { spacing, size, border }[category];
    const name = tokenParts(variable.name).join("-");
    const key = put(object, category === "border" ? name.replace(/^border-/, "") : name, resolved.value, variable);
    primitiveEntries.set(variable.id, { value: resolved.value, expression: `${category}[${JSON.stringify(key)}]`, radius: /^border-radius(?:-|$)/.test(name), category, key });
    if (category === "border") (name.startsWith("border-radius-") ? borderRadius : borderWidth)[key] = new CodeReference(`border[${JSON.stringify(key)}]`);
  }
  for (const variable of variables) {
    const c = collections.get(variable.collectionId), resolved = values.get(variable.id);
    if (!resolved || kebab(c.name) !== "size") continue;
    const entry = primitiveEntries.get(resolved.target.id);
    const destination = entry?.category === "border" ? (entry.radius ? borderRadius : borderWidth) : collectionSize;
    const value = entry?.value === resolved.value ? new CodeReference(entry.expression) : resolved.value;
    put(destination, kebab(String(variable.name).split("/").at(-1)), value, variable);
  }
  return { spacing, size, border, collectionSize, borderRadius, borderWidth };
}

/** Compile colours, families, dimensions, breakpoints and typography for Tailwind v3. */
function buildTailwind3Files(bundle, { onWarning = () => {} } = {}) {
  if (!Array.isArray(bundle.collections) || !Array.isArray(bundle.variables)) {
    throw new Error("Token bundle must contain collections and variables arrays");
  }
  const collections = new Map(bundle.collections.map(c => [c.id, c]));
  const byId = new Map(bundle.variables.map(v => [v.id, v]));
  const issueKeys = new Set();
  const warn = (code, message, variable, modeId) => {
    const issue = { code, message, variableId: variable.id, collectionId: variable.collectionId, ...(modeId ? { modeId } : {}) };
    const key = JSON.stringify(issue);
    if (!issueKeys.has(key)) { issueKeys.add(key); onWarning(issue); }
  };
  const variables = bundle.variables.filter(v => v.resolvedType === "COLOR" || (v.resolvedType === "STRING" && tokenName(v)))
    .sort((a, b) => compare(collections.get(a.collectionId)?.name || "", collections.get(b.collectionId)?.name || "") || compare(a.name, b.name) || compare(a.id, b.id));
  const names = new Map();
  const used = new Set();
  for (const variable of variables) {
    const base = tokenName(variable);
    let name = base;
    if (used.has(name)) {
      const suffix = kebab(variable.key || variable.id) || "duplicate";
      name = `${base}-${suffix}`;
      let count = 2;
      while (used.has(name)) name = `${base}-${suffix}-${count++}`;
      warn("NAME_COLLISION", `Renamed ${base} to ${name}`, variable);
    }
    names.set(variable.id, name);
    used.add(name);
  }
  const defaultMode = c => c.modes.find(m => kebab(m.name) === "light")?.id || c.defaultModeId;
  function cssValue(variable, modeId, stack = new Set(), literal = false) {
    const key = `${variable.id}:${modeId}`;
    if (stack.has(key)) { warn("CIRCULAR_ALIAS", "Circular alias skipped", variable, modeId); return null; }
    const value = variable.valuesByMode?.[modeId];
    if (value === undefined) { warn("MISSING_MODE_VALUE", "No value for collection mode", variable, modeId); return null; }
    const targetId = aliasId(value);
    if (targetId) {
      const target = byId.get(targetId);
      const collection = target && collections.get(target.collectionId);
      if (!target || !collection || !names.has(targetId)) {
        warn("UNRESOLVED_ALIAS", `Unavailable colour or family target: ${targetId}`, variable, modeId);
        return null;
      }
      if (target.resolvedType !== variable.resolvedType) {
        warn("UNSUPPORTED_TYPE", "Alias target has a different token type", variable, modeId);
        return null;
      }
      const sourceMode = collections.get(variable.collectionId)?.modes.find(m => m.id === modeId);
      const targetMode = collection.id === variable.collectionId ? modeId
        : collection.modes.find(m => kebab(m.name) === kebab(sourceMode?.name || ""))?.id || defaultMode(collection);
      const next = new Set(stack); next.add(key);
      const resolved = cssValue(target, targetMode, next, literal);
      return resolved === null ? null : literal ? resolved : `var(${names.get(targetId)})`;
    }
    const css = literalCss(variable, value);
    if (css === null) warn("UNSUPPORTED_TYPE", "Unsupported colour or family value", variable, modeId);
    if (literal && variable.resolvedType === "STRING" && css !== null) return value?.kind === "string" ? value.value : value;
    return css;
  }
  const colors = Object.create(null);
  const backgrounds = Object.create(null);
  const families = [];
  const configColorKey = variable => {
    const key = names.get(variable.id).slice("--color-".length);
    const collectionName = kebab(collections.get(variable.collectionId)?.name || "");
    if (collectionName === "language") return key.replace(/^foundation-/, "");
    if (["colours", "colors"].includes(collectionName) && kebab(String(variable.name).split("/")[0]) === "text") {
      return key.replace(/^text-/, "");
    }
    return key;
  };
  for (const variable of variables) {
    const c = collections.get(variable.collectionId);
    if (!c) { warn("MISSING_COLLECTION", "Collection not found", variable); continue; }
    if (cssValue(variable, defaultMode(c)) === null) continue;
    const name = names.get(variable.id);
    const reference = `var(${name})`;
    if (variable.resolvedType === "STRING") {
      const parts = String(variable.name).split("/").map(kebab);
      if (kebab(c.name) === "primitives" && parts[0] === "typography" && parts[1] === "family") {
        const value = cssValue(variable, defaultMode(c), new Set(), true);
        if (value !== null) families.push(value);
      }
      continue;
    }
    const key = configColorKey(variable);
    if (/^background(?:-|$)/.test(key)) {
      backgrounds[key.replace(/^background-?/, "") || "DEFAULT"] = reference;
    } else {
      const parts = tokenParts(variable.name);
      const primitive = /^(colour|colours|color|colors)$/.test(parts[0]);
      const split = key.indexOf("-");
      if (primitive && split > 0) {
        const group = key.slice(0, split);
        const shade = key.slice(split + 1);
        if (!colors[group]) colors[group] = Object.create(null);
        if (typeof colors[group] === "string") colors[group] = { DEFAULT: colors[group] };
        const literalPalette = kebab(c.name) === "primitives" && ["blue", "crimson", "grey", "pink", "red", "yellow"].includes(group);
        let color = literalPalette ? cssValue(variable, defaultMode(c), new Set(), true) : reference;
        // Preserve source opacity as an rgba literal for translucent primitive colors.
        if (literalPalette && color?.startsWith("rgb(")) {
          const [, r, g, b, alpha] = color.match(/^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/);
          color = `rgba(${r}, ${g}, ${b}, ${alpha})`;
        }
        colors[group][shade] = color;
      } else {
        if (colors[key] && typeof colors[key] === "object") colors[key].DEFAULT = reference;
        else colors[key] = reference;
      }
    }
  }
  const palettes = Object.create(null);
  const primitiveEntries = new Map();
  for (const variable of variables) {
    const collection = collections.get(variable.collectionId);
    if (kebab(collection?.name || "") !== "primitives" || variable.resolvedType !== "COLOR") continue;
    const key = names.get(variable.id).slice("--color-".length);
    const split = key.indexOf("-");
    const group = key.slice(0, split), shade = key.slice(split + 1);
    if (!["blue", "crimson", "grey", "pink", "red", "yellow"].includes(group) || !colors[group]?.[shade]) continue;
    palettes[group] = colors[group];
    const accessor = /^(0|[1-9]\d*)$/.test(shade) ? shade : JSON.stringify(shade);
    primitiveEntries.set(variable.id, { variable, value: cssValue(variable, defaultMode(collection), new Set(), true), expression: `colors.${group}[${accessor}]` });
  }
  for (const variable of variables) {
    const collection = collections.get(variable.collectionId);
    if (!["colours", "colors", "language"].includes(kebab(collection?.name || "")) || variable.resolvedType !== "COLOR") continue;
    const key = configColorKey(variable);
    const background = /^background(?:-|$)/.test(key);
    const literal = cssValue(variable, defaultMode(collection), new Set(), true);
    if (literal === null) continue;
    // Prefer the actual alias target; match literal tokens by value only as a fallback.
    let target = variable;
    const seen = new Set();
    while (!primitiveEntries.has(target.id) && !seen.has(target.id)) {
      seen.add(target.id);
      const c = collections.get(target.collectionId);
      const id = aliasId(target.valuesByMode?.[defaultMode(c)]);
      if (!id || !byId.has(id)) break;
      target = byId.get(id);
    }
    const aliased = primitiveEntries.get(target.id);
    const entry = aliased?.value === literal ? aliased : [...primitiveEntries.values()].find(entry => entry.value === literal);
    const value = entry ? new CodeReference(entry.expression)
      : literal.replace(/^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/, "rgba($1, $2, $3, $4)");
    if (background) backgrounds[key.replace(/^background-?/, "") || "DEFAULT"] = value;
    else colors[key] = value;
  }
  for (const group of Object.keys(palettes)) delete colors[group];
  const { spacing, size, border, collectionSize, borderRadius, borderWidth } = buildDimensions(bundle, { onWarning });
  const config = {
    content: ["./src/**/*.{astro,html,js,jsx,ts,tsx,vue}"],
    darkMode: "class",
    theme: {
      fontFamily: { sans: [...new Set(families.filter(f => !["Arial", "sans-serif"].includes(f))), "Arial", "sans-serif"] },
      // Extend backgroundColor so palette and semantic colours remain usable for bg-*.
      extend: {
        colors,
        backgroundColor: backgrounds,
        screens: buildBreakpointScreens(bundle),
        spacing: new CodeReference("{ ...spacing, ...size, ...collectionSize }"),
        borderRadius,
        borderWidth,
        fontSize: buildTypographyFontSizes(bundle, { onWarning })
      }
    },
    plugins: [function ({ addVariant }) { addVariant('no-hover', '@media (hover: none)'); }]
  };
  // Validate every source mode; the config references CSS variables supplied by the app.
  for (const variable of variables) {
    const collection = collections.get(variable.collectionId);
    if (collection) for (const mode of collection.modes) cssValue(variable, mode.id);
  }
  return {
    "tailwind.config.js": `// Generated on ${new Date().toISOString()}\nconst colors = ${toJsLiteral(palettes)};\n\nconst spacing = ${toJsLiteral(spacing)};\n\nconst size = ${toJsLiteral(size)};\n\nconst border = ${toJsLiteral(border)};\n\nconst collectionSize = ${toJsLiteral(collectionSize)};\n\nexport default ${toJsLiteral(config)};\n`
  };
}

async function main() {
  // v3 与 v4 共用 variables 中的 ZB 源文件。
  const tokenPath = path.resolve(process.argv[2] || process.env.FIGMA_VARIABLES_JSON || "variables/figma-zb.json");
  // ZB 的 v3 配置归入 dist/zb，保留自定义输出目录的能力。
  const outputPath = path.resolve(process.argv[3] || process.env.FIGMA_TAILWIND3_OUTPUT_DIR || "dist/zb/tailwind3");
  const warnings = [];
  const files = buildTailwind3Files(JSON.parse(await fs.readFile(tokenPath, "utf8")), {
    onWarning: issue => warnings.push(issue)
  });
  await fs.mkdir(outputPath, { recursive: true });
  for (const [name, contents] of Object.entries(files)) await fs.writeFile(path.join(outputPath, name), contents, "utf8");
  for (const issue of warnings) console.warn(`[${issue.code}] ${issue.message} (${issue.variableId || issue.collectionId})`);
  console.log(`Generated Tailwind v3 config in ${outputPath} (${warnings.length} warnings)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(`Tailwind v3 export failed: ${error.message}`); process.exitCode = 1; });
}

export { buildTailwind3Files, buildTypographyFontSizes, buildDimensions };

#!/usr/bin/env node
/**
 * Compiles `demo/input.css` into self-contained `demo/styles.css` using
 * Tailwind CSS v4 (`@tailwindcss/postcss`) and ensures `demo/.nojekyll` exists
 * so GitHub Pages serves all static assets cleanly with zero external CSS CDNs.
 */

import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";

const rootDir = process.cwd();
const demoDir = path.join(rootDir, "demo");
const inputPath = path.join(demoDir, "input.css");
const outputPath = path.join(demoDir, "styles.css");
const nojekyllPath = path.join(demoDir, ".nojekyll");
const indexPath = path.join(demoDir, "index.html");

const cssInput = fs.readFileSync(inputPath, "utf8");
const result = await postcss([tailwindcss({ base: demoDir })]).process(cssInput, {
  from: inputPath,
  to: outputPath,
});

fs.writeFileSync(outputPath, result.css, "utf8");
fs.writeFileSync(nojekyllPath, "", "utf8");

const html = fs.readFileSync(indexPath, "utf8");
if (!html.includes('./styles.css')) {
  throw new Error("demo/index.html must link ./styles.css");
}
if (html.includes("cdn.tailwindcss.com")) {
  throw new Error("demo/index.html must NOT reference cdn.tailwindcss.com");
}

const stats = fs.statSync(outputPath);
if (stats.size < 4096) {
  throw new Error(`Compiled demo/styles.css unexpectedly small (${stats.size} bytes)`);
}

console.log(
  `[build:demo] Compiled demo/styles.css (${(stats.size / 1024).toFixed(1)} KB) and verified demo/.nojekyll`
);

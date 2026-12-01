// Bump the extension version in manifest.json (single source of truth).
// Usage: node tools/bump-version.mjs [patch|minor|major]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.resolve(here, "..", "douyin-glass-skin", "manifest.json");
const kind = process.argv[2] || "patch";
const raw = fs.readFileSync(file, "utf8");
const json = JSON.parse(raw);
const parts = String(json.version || "0.0.0").split(".").map((n) => Number(n) || 0);
while (parts.length < 3) parts.push(0);
if (kind === "major") { parts[0] += 1; parts[1] = 0; parts[2] = 0; }
else if (kind === "minor") { parts[1] += 1; parts[2] = 0; }
else { parts[2] += 1; }
json.version = parts.join(".");
fs.writeFileSync(file, JSON.stringify(json, null, 2) + "\n", "utf8");
console.log(`version -> ${json.version}`);
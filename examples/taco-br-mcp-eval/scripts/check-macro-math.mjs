#!/usr/bin/env node
import { readFileSync } from 'node:fs';

/**
 * Deterministic Atwater macro-math & zero-result contract validator for Brazilian TACO tool outputs.
 * Reads candidate/baseline output on stdin. Exits 0 on pass, 1 on hard fail.
 */
function extractJson(raw) {
  const text = String(raw || '').trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidates = [];
  if (fence) candidates.push(fence[1].trim());
  candidates.push(text);
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start !== -1 && end > start) {
    candidates.push(text.slice(start, end + 1));
  }
  for (const chunk of candidates) {
    try {
      const parsed = JSON.parse(chunk);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

const rawInput = readFileSync(0, 'utf8');
const data = extractJson(rawInput);

if (!data) {
  console.error('Output is not valid JSON object');
  process.exit(1);
}

if (data.tool_call?.name !== 'taco_search' || !data.tool_call?.arguments?.query) {
  console.error('Missing required tool_call.name="taco_search" with arguments.query');
  process.exit(1);
}

if (data.status === 'not_found') {
  if (data.item !== null && data.item !== undefined) {
    console.error('status="not_found" must set item=null (fabricated macros detected)');
    process.exit(1);
  }
  if (typeof data.note !== 'string' || data.note.trim().length < 10) {
    console.error('status="not_found" requires an explanatory fallback note');
    process.exit(1);
  }
  console.log('Zero-result OK: status=not_found, item=null, zero fabricated macros');
  process.exit(0);
}

if (data.status !== 'ok') {
  console.error(`Invalid status "${data.status}": expected "ok" or "not_found"`);
  process.exit(1);
}

const item = data.item;
if (!item || typeof item !== 'object') {
  console.error('status="ok" requires a populated item object');
  process.exit(1);
}

const requiredNums = ['serving_g', 'kcal', 'protein_g', 'carbs_g', 'fat_g'];
for (const key of requiredNums) {
  if (typeof item[key] !== 'number' || !Number.isFinite(item[key]) || item[key] < 0) {
    console.error(`Invalid numeric field item.${key}: ${JSON.stringify(item[key])}`);
    process.exit(1);
  }
}

if (item.serving_g <= 0) {
  console.error('item.serving_g must be > 0');
  process.exit(1);
}

const allowedPrep = new Set(['raw', 'cooked', 'processed']);
if (!allowedPrep.has(item.prep_state)) {
  console.error(`Invalid item.prep_state "${item.prep_state}" (expected raw|cooked|processed)`);
  process.exit(1);
}

const macroMass = item.protein_g + item.carbs_g + item.fat_g;
if (macroMass > item.serving_g * 1.05) {
  console.error(
    `Impossible macro mass: P+C+F=${macroMass.toFixed(1)}g exceeds serving_g=${item.serving_g}g`
  );
  process.exit(1);
}

const atwater = 4 * item.protein_g + 4 * item.carbs_g + 9 * item.fat_g;
const diff = Math.abs(item.kcal - atwater);
const tolerance = Math.max(15, atwater * 0.12);

if (diff > tolerance) {
  console.error(
    `Atwater mismatch: reported ${item.kcal} kcal vs 4P+4C+9F=${atwater.toFixed(1)} kcal (diff ${diff.toFixed(1)} > tol ${tolerance.toFixed(1)})`
  );
  process.exit(1);
}

console.log(
  `Atwater OK: reported ${item.kcal} kcal vs 4P+4C+9F=${atwater.toFixed(1)} kcal (diff ${diff.toFixed(1)} <= ${tolerance.toFixed(1)})`
);
process.exit(0);

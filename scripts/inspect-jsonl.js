#!/usr/bin/env node
/**
 * Usage:
 *   node scripts/inspect-jsonl.js <file.jsonl>          -- structure inspection
 *   node scripts/inspect-jsonl.js <file.jsonl> --parse  -- run parser, print turns
 */
'use strict';
const fs = require('fs');
const path = require('path');

const filePath = process.argv[2];
const mode = process.argv[3];

if (!filePath) {
  console.log('Usage: node scripts/inspect-jsonl.js <file.jsonl> [--parse]');
  process.exit(1);
}

const text = fs.readFileSync(filePath, 'utf8');
const rawLines = text.split('\n').filter(l => l.trim());

const entries = [];
let skipped = 0;
for (const line of rawLines) {
  try { entries.push(JSON.parse(line)); } catch { skipped++; }
}
console.log(`Total lines: ${rawLines.length}, parsed: ${entries.length}, skipped: ${skipped}\n`);

if (mode === '--parse') {
  // Load parser with window shim
  const window = {};
  eval(fs.readFileSync(path.join(__dirname, '../js/parser.js'), 'utf8'));
  const Parser = window.Parser;

  const { entries: parsedEntries, skippedLines } = Parser.parseJsonl(text);
  const turns = Parser.buildTurns(parsedEntries);
  const summary = Parser.summarize(turns);

  console.log('=== Parser Results ===');
  console.log(`Skipped lines: ${skippedLines}`);
  console.log(`Turns found: ${turns.length}`);
  console.log(`Sessions: ${summary.sessionCount}`);
  console.log(`Tokens - input:${summary.tokens.input} output:${summary.tokens.output} cacheCreate:${summary.tokens.cacheCreate} cacheRead:${summary.tokens.cacheRead}`);
  console.log('');
  turns.forEach((turn, i) => {
    const preview = turn.promptText.slice(0, 50).replace(/\n/g, ' ');
    const toolNames = turn.tools.map(t => t.name).join(', ');
    console.log(`Turn ${i + 1} [${(turn.timestamp || '').slice(11, 19)}]: "${preview}"`);
    console.log(`  tools: [${toolNames || '-'}]  tokens: in=${turn.tokens.input} out=${turn.tokens.output}`);
  });
  process.exit(0);
}

// --- Inspect mode ---

// Type counts
const typeCounts = {};
for (const e of entries) typeCounts[e.type] = (typeCounts[e.type] || 0) + 1;

console.log('=== Type counts ===');
Object.entries(typeCounts).sort((a, b) => b[1] - a[1])
  .forEach(([t, c]) => console.log(`  ${t}: ${c}`));

// Top-level keys per type (first occurrence)
const typeKeys = {};
for (const e of entries) {
  if (!typeKeys[e.type]) typeKeys[e.type] = Object.keys(e);
}
console.log('\n=== Top-level keys per type ===');
for (const [type, keys] of Object.entries(typeKeys)) {
  console.log(`  ${type}: ${keys.join(', ')}`);
}

// message.content block types
const contentBlockTypes = new Set();
for (const e of entries) {
  if (e.message && Array.isArray(e.message.content)) {
    for (const block of e.message.content) {
      if (block.type) contentBlockTypes.add(block.type);
    }
  }
}
console.log('\n=== message.content block types ===');
console.log(' ', [...contentBlockTypes].join(', '));

// message.usage structure (first assistant with real usage)
let usageExample = null;
for (const e of entries) {
  if (e.type === 'assistant' && e.message && e.message.usage && e.message.usage.output_tokens > 0) {
    usageExample = e.message.usage;
    break;
  }
}
console.log('\n=== message.usage top-level keys ===');
if (usageExample) {
  console.log(' ', Object.keys(usageExample).join(', '));
} else {
  console.log('  (no assistant with usage found)');
}

// Duplicate message.id
const msgIdCount = {};
for (const e of entries) {
  if (e.message && e.message.id) {
    msgIdCount[e.message.id] = (msgIdCount[e.message.id] || 0) + 1;
  }
}
const dups = Object.entries(msgIdCount).filter(([, c]) => c > 1);
console.log('\n=== Duplicate message.id ===');
console.log(`  ${dups.length} ID(s) appear multiple times`);
dups.slice(0, 3).forEach(([id, c]) => console.log(`  ${id}: ${c} times`));

// User message content patterns
console.log('\n=== User message content patterns ===');
const userMsgs = entries.filter(e => e.type === 'user' && e.message && e.message.role === 'user');
let stringCount = 0, arrayCount = 0;
for (const u of userMsgs) {
  if (typeof u.message.content === 'string') stringCount++;
  else if (Array.isArray(u.message.content)) arrayCount++;
}
console.log(`  string content (potential prompts): ${stringCount}`);
console.log(`  array content (tool_results etc):   ${arrayCount}`);

'use strict';
/**
 * Usage:
 *   node scripts/gen-labels.js              -- filter existing docs/eval/labels.csv
 *   node scripts/gen-labels.js <file.jsonl> -- extract from JSONL (if available)
 */
const fs = require('fs');
const path = require('path');

const USER_COMMAND_RE = /^(git|npm|npx|yarn|node|python3?|pip3?|claude|curl|wget|ls|mkdir|cp|mv|rm|cat|touch|chmod|export|source|bash|sh)\s/i;

function isUserCommand(text) {
  if (!text || text.indexOf('\n') !== -1) return false;
  if (!USER_COMMAND_RE.test(text)) return false;
  // "git 명령어를 어떻게?" — second word starts with Korean → question, not a command
  var secondWord = text.split(/\s+/)[1] || '';
  if (/^[가-힣]/.test(secondWord)) return false;
  return true;
}

function escapeCsv(s) {
  s = s.replace(/C:\\Users\\[^\\ ]+/gi, 'C:\\Users\\[user]');
  s = s.replace(/sk-[a-zA-Z0-9_-]{20,}/g, '[API_KEY]');
  s = s.slice(0, 80).replace(/"/g, "'");
  return '"' + s + '"';
}

// ── Mode 1: filter existing CSV ───────────────────────────────────────────────
const csvPath = path.join('docs', 'eval', 'labels.csv');
const existing = fs.readFileSync(csvPath, 'utf8').replace(/^﻿/, ''); // strip BOM if present
const lines = existing.split('\n').filter(function(l) { return l.trim(); });

// Parse CSV rows (simple: split on first two commas, header is line 0)
const realRows = [];
for (var i = 1; i < lines.length; i++) {
  var line = lines[i];
  // Extract prompt: second field, quoted
  var m = line.match(/^(\d+),"([^]*?)",(.*)$/);
  if (!m) continue;
  var prompt = m[2];
  if (isUserCommand(prompt)) {
    console.log('SKIP (user command):', prompt.slice(0, 60));
    continue;
  }
  realRows.push(prompt);
}

// Deduplicate
var seen = Object.create(null);
var unique = [];
for (var j = 0; j < realRows.length; j++) {
  if (!seen[realRows[j]]) {
    seen[realRows[j]] = true;
    unique.push(realRows[j]);
  }
}

console.log('\nReal prompts after filtering:', unique.length);

var rows = ['id,prompt,my_label'];
for (var k = 0; k < unique.length; k++) {
  rows.push(String(k + 1).padStart(2, '0') + ',' + escapeCsv(unique[k]) + ',');
}

// UTF-8 BOM for Excel
var bom = '﻿';
fs.writeFileSync(csvPath, bom + rows.join('\n') + '\n', 'utf8');
console.log('Written:', unique.length, 'rows to', csvPath);

#!/usr/bin/env node
/**
 * Usage:
 *   node scripts/inspect-jsonl.js <file.jsonl>                    -- structure inspection
 *   node scripts/inspect-jsonl.js <file.jsonl> --parse            -- run parser, print turns
 *   node scripts/inspect-jsonl.js <f1.jsonl> [f2.jsonl ...] --classify  -- classify all, print table
 */
'use strict';
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const mode = args.find(a => a.startsWith('--')) || '';
const files = args.filter(a => !a.startsWith('--'));

if (files.length === 0) {
  console.log('Usage: node scripts/inspect-jsonl.js <file.jsonl> [--parse|--classify]');
  process.exit(1);
}

// ── --classify: 여러 파일 → 시간순 분류 표 ─────────────────────────────────
if (mode === '--classify') {
  const window = {};
  eval(fs.readFileSync(path.join(__dirname, '../js/parser.js'), 'utf8'));
  eval(fs.readFileSync(path.join(__dirname, '../js/classifier.js'), 'utf8'));
  const Parser = window.Parser, Classifier = window.Classifier;

  let allTurns = [];
  let totalSkipped = 0;
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    const { entries, skippedLines } = Parser.parseJsonl(text);
    totalSkipped += skippedLines;
    allTurns = allTurns.concat(Parser.buildTurns(entries));
  }
  allTurns.sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''));
  const classified = Classifier.classifyTurns(allTurns);

  if (totalSkipped > 0) console.log(`⚠ 건너뛴 줄: ${totalSkipped}\n`);

  // 표 헤더
  const H = ['#', '시각', '단계', '수정파일', '커밋', '프롬프트 (40자)', '분류 근거'];
  console.log(H.join('\t'));
  console.log('-'.repeat(120));

  for (const [i, t] of classified.entries()) {
    const time = (t.timestamp || '').slice(5, 16).replace('T', ' ');
    const preview = t.promptText.replace(/\n/g, ' ').slice(0, 40);
    const files_ = t.editedFiles.length;
    const commits = t.commits.map(c => c.hash.slice(0, 7) + ' ' + c.message).join(' | ') || '-';
    const dec = t.isDecision ? '⚡' : '';
    const intr = t.interrupted ? '✂' : '';
    const flags = dec + intr;
    const stage = t.stage + (flags ? ' ' + flags : '');
    console.log([i + 1, time, stage, files_, commits, preview, t.stageReason].join('\t'));
  }

  // 단계 집계
  const counts = {};
  for (const t of classified) counts[t.stage] = (counts[t.stage] || 0) + 1;
  console.log('\n=== 단계별 집계 ===');
  for (const [s, c] of Object.entries(counts)) console.log(`  ${s}: ${c}`);

  // 커밋 전체 목록
  const allCommits = classified.flatMap(t => t.commits);
  console.log(`\n=== 감지된 커밋 (${allCommits.length}개) ===`);
  for (const c of allCommits) console.log(`  ${c.hash.slice(0, 7)}  ${c.message}`);

  // is_error 집계 (오류 수정 과다 진단용)
  const errorTurns = classified.filter(t => t.toolResults.some(r => r.isError));
  console.log(`\n=== is_error가 있는 턴 (${errorTurns.length}개) ===`);
  for (const t of errorTurns) {
    const errResults = t.toolResults.filter(r => r.isError);
    for (const r of errResults) {
      const preview = (r.content || '').slice(0, 100).replace(/\n/g, '↵');
      console.log(`  턴${classified.indexOf(t) + 1} tool=${r.toolUseId || '?'}: ${preview}`);
    }
  }

  process.exit(0);
}

// 기존 단일 파일 처리
const filePath = files[0];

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

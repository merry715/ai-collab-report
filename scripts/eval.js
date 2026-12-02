'use strict';
/**
 * Usage: node scripts/eval.js [--round N] [--note "규칙 변경 요약"]
 * Reads docs/eval/labels.csv, classifies each prompt text-only,
 * prints a comparison table + confusion matrix, and appends to docs/eval/RESULTS.md.
 */
const fs   = require('fs');
const path = require('path');

// ── Load classifier with window shim ─────────────────────────────────────────
const window = {};
eval(fs.readFileSync(path.join(__dirname, '../js/classifier.js'), 'utf8')); // eslint-disable-line no-eval
const Classifier = window.Classifier;

// ── Read labels.csv ───────────────────────────────────────────────────────────
const csvPath = path.join(__dirname, '../docs/eval/labels.csv');
const csvText = fs.readFileSync(csvPath, 'utf8').replace(/^﻿/, '');
const csvLines = csvText.trim().split('\n').slice(1); // skip header

const records = csvLines.map(function (line) {
  var m = line.match(/^(\d+),"([^]*?)",(.+)$/);
  if (!m) return null;
  return { id: m[1], prompt: m[2], myLabel: m[3].trim() };
}).filter(Boolean);

// ── Classify text-only (no tool info) ────────────────────────────────────────
var results = records.map(function (r) {
  var turn = {
    promptText: r.prompt,
    tools: [],
    toolResults: [],
    userCommands: [],
    interrupted: false,
  };
  var classified = Classifier.classifyTurns([turn])[0];
  return {
    id: r.id,
    prompt: r.prompt,
    myLabel: r.myLabel,
    classifierLabel: classified.stage,
    stageReason: classified.stageReason,
    match: classified.stage === r.myLabel,
  };
});

// ── Print comparison table ────────────────────────────────────────────────────
var colW = [4, 10, 10, 4, 36];
function pad(s, w) { return String(s).slice(0, w).padEnd(w); }

console.log('\n' + ['ID', '사람 라벨', '분류기', '일치', '사유'].map(function (h, i) { return pad(h, colW[i]); }).join(' | '));
console.log(colW.map(function (w) { return '-'.repeat(w); }).join('-|-'));

for (var i = 0; i < results.length; i++) {
  var r = results[i];
  var icon = r.match ? '✓' : '✗';
  console.log([r.id, r.myLabel, r.classifierLabel, icon, r.stageReason].map(function (v, j) { return pad(v, colW[j]); }).join(' | '));
}

// ── Accuracy ─────────────────────────────────────────────────────────────────
var matchCount = results.filter(function (r) { return r.match; }).length;
var total = results.length;
var pct = (matchCount / total * 100).toFixed(1);
console.log('\n일치: ' + matchCount + '/' + total + ' (' + pct + '%)');

// ── Confusion matrix ──────────────────────────────────────────────────────────
var stages = ['계획', '구현', '검증', '오류 수정', '기타'];
var matrix = {};
stages.forEach(function (a) {
  matrix[a] = {};
  stages.forEach(function (p) { matrix[a][p] = 0; });
});
results.forEach(function (r) {
  if (matrix[r.myLabel] && matrix[r.myLabel][r.classifierLabel] !== undefined) {
    matrix[r.myLabel][r.classifierLabel]++;
  }
});

var hdr = ['(실제\\예측)', '계획', '구현', '검증', '오류수정', '기타'];
var cw = [10, 4, 4, 4, 6, 4];
console.log('\n혼동표 (행: 실제 / 열: 분류기):');
console.log(hdr.map(function (h, i) { return pad(h, cw[i]); }).join(' | '));
console.log(cw.map(function (w) { return '-'.repeat(w); }).join('-|-'));
stages.forEach(function (actual) {
  var row = [actual].concat(stages.map(function (pred) { return String(matrix[actual][pred]); }));
  console.log(row.map(function (v, i) { return pad(v, cw[i]); }).join(' | '));
});

// ── Append to RESULTS.md ──────────────────────────────────────────────────────
var resultsPath = path.join(__dirname, '../docs/eval/RESULTS.md');
var existingContent = '';
var roundNum = 1;
if (fs.existsSync(resultsPath)) {
  existingContent = fs.readFileSync(resultsPath, 'utf8');
  var found = existingContent.match(/## \d+회차/g);
  if (found) roundNum = found.length + 1;
}

// Parse CLI args
var note = '';
var args = process.argv.slice(2);
for (var k = 0; k < args.length - 1; k++) {
  if (args[k] === '--note') { note = args[k + 1]; break; }
}
if (args.indexOf('--round') !== -1) {
  var rIdx = args.indexOf('--round');
  roundNum = parseInt(args[rIdx + 1], 10) || roundNum;
}

var today = new Date().toISOString().slice(0, 10);
var confusionLines = [
  '',
  '```',
  hdr.map(function (h, i) { return pad(h, cw[i]); }).join(' | '),
  cw.map(function (w) { return '-'.repeat(w); }).join('-|-'),
];
stages.forEach(function (actual) {
  var row = [actual].concat(stages.map(function (pred) { return String(matrix[actual][pred]); }));
  confusionLines.push(row.map(function (v, i) { return pad(v, cw[i]); }).join(' | '));
});
confusionLines.push('```');

var entry = [
  '',
  '## ' + roundNum + '회차 – ' + today,
  '- 일치: ' + matchCount + '/' + total + ' (' + pct + '%)',
  '- 규칙 변경: ' + (note || '없음 (초기 측정)'),
].concat(confusionLines).join('\n');

var header = existingContent ? '' : '# 분류기 일치율 측정 결과\n';
fs.writeFileSync(resultsPath, header + existingContent + entry + '\n', 'utf8');
console.log('\nRESULTS.md에 ' + roundNum + '회차 추가됨.');

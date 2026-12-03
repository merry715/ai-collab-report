'use strict';
/**
 * Usage: node scripts/eval-final.js ["회차 레이블"]
 *
 * - 세션 .jsonl 전부(현재 세션 제외)를 parser → classifier로 분석
 * - docs/eval/labels-final.csv와 세션+프롬프트 앞부분으로 짝 맞추기
 * - "제외(압축 요약)" 행은 평가에서 제외
 * - 단계: 일치율, 혼동표, 오분류 항목
 * - 방향 전환: 정밀도·재현율·F1, 오탐·미탐 목록
 * - docs/eval/RESULTS.md에 결과 추가
 */

const fs   = require('fs');
const path = require('path');

// ─── 경로 설정 ────────────────────────────────────────────────────────────
const PROJECT_DIR     = path.resolve(__dirname, '..');
const SESSION_DIR     = path.join(
  process.env.USERPROFILE || process.env.HOME || '',
  '.claude', 'projects', 'C--VibeCoding-Study-04'
);
const CURRENT_SESSION = '08967086-e460-4477-b291-5ae7bc11a34f.jsonl';
const CSV_PATH        = path.join(PROJECT_DIR, 'docs', 'eval', 'labels-final.csv');
const OUT_PATH        = path.join(PROJECT_DIR, 'docs', 'eval', 'RESULTS.md');

const RUN_LABEL = process.argv[2] || '최종 1회차 (수정 전, 처음 보는 데이터)';

// ─── window shim으로 parser.js / classifier.js 로드 ──────────────────────
const window = {};
eval(fs.readFileSync(path.join(PROJECT_DIR, 'js', 'parser.js'),     'utf8')); // eslint-disable-line no-eval
eval(fs.readFileSync(path.join(PROJECT_DIR, 'js', 'classifier.js'), 'utf8')); // eslint-disable-line no-eval
const Parser     = window.Parser;
const Classifier = window.Classifier;

// ─── CSV 파서 ────────────────────────────────────────────────────────────
function csvRow(line) {
  const cols = []; let i = 0, q = false, cur = '';
  while (i < line.length) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 2; }
      else if (ch === '"')                   { q = false; i++; }
      else                                   { cur += ch;  i++; }
    } else {
      if      (ch === '"') { q = true; i++; }
      else if (ch === ',') { cols.push(cur); cur = ''; i++; }
      else                 { cur += ch; i++; }
    }
  }
  cols.push(cur);
  return cols;
}
function parseCsv(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  const header = csvRow(lines[0]);
  return lines.slice(1).map(line => {
    const cols = csvRow(line);
    const row = {};
    header.forEach((h, i) => { row[h] = cols[i] !== undefined ? cols[i] : ''; });
    return row;
  });
}

// ─── 프롬프트 정규화 (매칭용, 첫 줄 최대 80자) ───────────────────────────
function normP(text, len = 80) {
  return (text || '').split('\n')[0].trim().replace(/…$/, '').slice(0, len).trim();
}

// ─── Markdown 헬퍼 ──────────────────────────────────────────────────────
function esc(s) { return String(s || '').replace(/\|/g, '\\|'); }

// ─── Main ────────────────────────────────────────────────────────────────
function main() {
  // 1. JSONL 로드 → parser → classifier
  const files = fs.readdirSync(SESSION_DIR)
    .filter(f => f.endsWith('.jsonl') && f !== CURRENT_SESSION)
    .sort();

  let allTurns = [];
  for (const fname of files) {
    const fpath = path.join(SESSION_DIR, fname);
    const text  = fs.readFileSync(fpath, 'utf8');
    const { entries } = Parser.parseJsonl(text);
    const turns = Parser.buildTurns(entries);
    allTurns = allTurns.concat(turns);
  }

  // 시간순 정렬
  allTurns.sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''));
  const classified = Classifier.classifyTurns(allTurns);
  process.stderr.write(`JSONL: ${files.length}개 세션, ${allTurns.length}턴 분류 완료\n`);

  // 2. CSV 로드 (제외 행 제거)
  const allLabels = parseCsv(fs.readFileSync(CSV_PATH, 'utf8'));
  const labels = allLabels.filter(r => r.my_stage && !r.my_stage.startsWith('제외'));
  process.stderr.write(`레이블: ${allLabels.length}개 중 ${labels.length}개 평가 대상\n`);

  // 3. 세션 prefix + 프롬프트 prefix로 매칭
  const usedIdx = new Set();
  const matched = [];
  for (const lbl of labels) {
    const ls = lbl.session;
    const lp = normP(lbl.prompt);
    let found = -1;
    for (let i = 0; i < classified.length; i++) {
      if (usedIdx.has(i)) continue;
      const t = classified[i];
      if ((t.sessionId || '').slice(0, 8) !== ls) continue;
      const tp = normP(t.promptText);
      // 양쪽 중 짧은 쪽이 긴 쪽의 접두어이면 매칭
      if (tp === lp || tp.startsWith(lp) || lp.startsWith(tp)) { found = i; break; }
    }
    if (found >= 0) {
      usedIdx.add(found);
      matched.push({ lbl, turn: classified[found] });
    } else {
      process.stderr.write(`[매칭 실패] id=${lbl.id} session=${lbl.session} "${lbl.prompt.slice(0, 40)}"\n`);
    }
  }
  process.stderr.write(`매칭: ${matched.length} / ${labels.length}\n`);

  // ── 단계 지표 ──────────────────────────────────────────────────────────
  const STAGES = ['계획', '구현', '검증', '오류 수정', '기타'];
  const nCorrect = matched.filter(m => m.lbl.my_stage === m.turn.stage).length;
  const nTotal   = matched.length;

  // 혼동표
  const conf = {};
  STAGES.forEach(r => { conf[r] = {}; STAGES.forEach(c => { conf[r][c] = 0; }); });
  for (const { lbl, turn } of matched) {
    if (!conf[lbl.my_stage]) conf[lbl.my_stage] = {};
    conf[lbl.my_stage][turn.stage] = (conf[lbl.my_stage][turn.stage] || 0) + 1;
  }

  // 오분류
  const wrong = matched
    .filter(m => m.lbl.my_stage !== m.turn.stage)
    .map(m => ({
      id:     m.lbl.id,
      human:  m.lbl.my_stage,
      pred:   m.turn.stage,
      reason: m.turn.stageReason,
      prompt: m.lbl.prompt.slice(0, 50),
    }));

  // 콘솔: 단계 비교표
  const colW = [3, 10, 10, 2, 40];
  const pad  = (s, w) => String(s || '').slice(0, w).padEnd(w);
  console.log('\n' + ['id', '사람', '분류기', '✓', 'stageReason'].map((h, i) => pad(h, colW[i])).join(' | '));
  console.log(colW.map(w => '-'.repeat(w)).join('-|-'));
  for (const { lbl, turn } of matched) {
    const ok = lbl.my_stage === turn.stage;
    console.log([lbl.id, lbl.my_stage, turn.stage, ok ? '✓' : '✗', turn.stageReason]
      .map((v, i) => pad(v, colW[i])).join(' | '));
  }
  console.log(`\n단계 일치: ${nCorrect} / ${nTotal} (${(nCorrect / nTotal * 100).toFixed(1)}%)`);

  // ── 방향 전환 지표 ─────────────────────────────────────────────────────
  const dm = matched.filter(m => m.lbl.my_decision === '예' || m.lbl.my_decision === '아니오');
  const TP  = dm.filter(m => m.lbl.my_decision === '예'    &&  m.turn.isDecision).length;
  const FP  = dm.filter(m => m.lbl.my_decision === '아니오' &&  m.turn.isDecision).length;
  const FN  = dm.filter(m => m.lbl.my_decision === '예'    && !m.turn.isDecision).length;
  const TN  = dm.filter(m => m.lbl.my_decision === '아니오' && !m.turn.isDecision).length;
  const P   = TP + FP > 0 ? TP / (TP + FP) : 0;
  const R   = TP + FN > 0 ? TP / (TP + FN) : 0;
  const F1  = P + R > 0 ? 2 * P * R / (P + R) : 0;

  const fpItems = dm
    .filter(m => m.lbl.my_decision === '아니오' && m.turn.isDecision)
    .map(m => ({ id: m.lbl.id, prompt: m.lbl.prompt.slice(0, 55), reason: m.turn.decisionReason }));
  const fnItems = dm
    .filter(m => m.lbl.my_decision === '예' && !m.turn.isDecision)
    .map(m => ({ id: m.lbl.id, prompt: m.lbl.prompt.slice(0, 55) }));

  console.log(`\n방향 전환 TP=${TP} FP=${FP} FN=${FN} TN=${TN}`);
  console.log(`정밀도 ${(P*100).toFixed(1)}%  재현율 ${(R*100).toFixed(1)}%  F1 ${(F1*100).toFixed(1)}%`);

  // ── RESULTS.md 생성 ────────────────────────────────────────────────────
  const today     = new Date().toISOString().slice(0, 10);
  const usedTrue  = STAGES.filter(s => matched.some(m => m.lbl.my_stage === s));
  const usedPred  = STAGES.filter(s => matched.some(m => m.turn.stage === s));
  const lines     = [];

  lines.push(`## ${RUN_LABEL} · ${today}`);
  lines.push('');
  lines.push(`> 세션 ${files.length}개 · 분류 ${classified.length}턴 · 평가 ${nTotal}개 ` +
             `(전체 ${allLabels.length}행 중 제외 ${allLabels.length - labels.length}행 제거)`);
  lines.push('');

  // 단계 분류
  lines.push('### 단계 분류');
  lines.push('');
  lines.push(`**일치율: ${nCorrect} / ${nTotal} = ${(nCorrect / nTotal * 100).toFixed(1)}%**`);
  lines.push('');
  lines.push('**혼동표** (행=사람 라벨, 열=분류기 예측)');
  lines.push('');
  lines.push(`| 실제\\\\예측 | ${usedPred.map(esc).join(' | ')} |`);
  lines.push(`|${'---|'.repeat(usedPred.length + 1)}`);
  for (const r of usedTrue) {
    const cells = usedPred.map(c => { const v = (conf[r] || {})[c] || 0; return r === c ? `**${v}**` : String(v); });
    lines.push(`| ${esc(r)} | ${cells.join(' | ')} |`);
  }
  lines.push('');

  if (wrong.length) {
    lines.push('**오분류 항목**');
    lines.push('');
    lines.push('| id | 사람 | 분류기 | 프롬프트 | stageReason |');
    lines.push('|----|------|--------|----------|-------------|');
    for (const w of wrong) {
      lines.push(`| ${w.id} | ${esc(w.human)} | ${esc(w.pred)} | ${esc(w.prompt)} | ${esc(w.reason)} |`);
    }
    lines.push('');
  }

  // 방향 전환
  lines.push('### 방향 전환 감지');
  lines.push('');
  lines.push('| 지표 | 값 |');
  lines.push('|------|----|');
  lines.push(`| TP / FP / FN / TN | ${TP} / ${FP} / ${FN} / ${TN} |`);
  lines.push(`| 정밀도 | ${(P * 100).toFixed(1)}% |`);
  lines.push(`| 재현율 | ${(R * 100).toFixed(1)}% |`);
  lines.push(`| F1 | ${(F1 * 100).toFixed(1)}% |`);
  lines.push('');

  if (fpItems.length) {
    lines.push('**오탐 (FP: 사람=아니오, 분류기=예)**');
    lines.push('');
    lines.push('| id | 프롬프트 | decisionReason |');
    lines.push('|----|----------|----------------|');
    for (const f of fpItems) lines.push(`| ${f.id} | ${esc(f.prompt)} | ${esc(f.reason)} |`);
    lines.push('');
  }

  if (fnItems.length) {
    lines.push('**미탐 (FN: 사람=예, 분류기=아니오)**');
    lines.push('');
    lines.push('| id | 프롬프트 |');
    lines.push('|----|----------|');
    for (const f of fnItems) lines.push(`| ${f.id} | ${esc(f.prompt)} |`);
    lines.push('');
  }

  const section = lines.join('\n') + '\n';

  // 파일에 추가
  const existing = fs.existsSync(OUT_PATH)
    ? fs.readFileSync(OUT_PATH, 'utf8')
    : '# eval-final 평가 결과\n\n';
  fs.writeFileSync(OUT_PATH, existing + '\n' + section, 'utf8');

  console.log('\n' + section);
  console.log(`저장: ${OUT_PATH}`);
}

main();

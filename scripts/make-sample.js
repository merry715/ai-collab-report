'use strict';
/**
 * 실제 Claude Code 세션 JSONL을 읽어 민감 정보를 가리고
 * 내용을 압축해 samples/sample-session.js 로 저장한다.
 *
 * 사용법: node scripts/make-sample.js
 */
const fs   = require('fs');
const path = require('path');

const JSONL_DIR = path.join(
  process.env.USERPROFILE || process.env.HOME,
  '.claude', 'projects', 'C--VibeCoding-Study-04'
);
const ROOT   = path.join(__dirname, '..');
const OUTPUT = path.join(ROOT, 'samples', 'sample-session.js');

// ── 민감 정보 가리기 (export.js 의 mask 와 동일 로직) ───────────────────────

// --mask 옵션으로 추가 지정한 이름들 (경로 패턴에 나타나지 않는 식별자)
const _cliMaskNames = new Set();
// --exclude 옵션으로 제외할 세션 ID (파일명 접두사 일치)
const _excludeIds = new Set();
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === '--mask' && process.argv[i + 1]) {
    process.argv[i + 1].split(',').forEach(n => { const t = n.trim(); if (t) _cliMaskNames.add(t); });
    i++;
  }
  if (process.argv[i] === '--exclude' && process.argv[i + 1]) {
    process.argv[i + 1].split(',').forEach(n => { const t = n.trim(); if (t) _excludeIds.add(t); });
    i++;
  }
}

// 전역 프리스캔으로 발견한 사용자명 (파일 로드 후 채워짐)
const _globalUsernames = new Set();

function extractUsernames(text) {
  const names = new Set();
  const re = /(?:[Cc]:[\\\/][Uu]sers[\\\/]|\/[Uu]sers\/|\/home\/)([A-Za-z0-9_.-]+)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[1] && m[1].length > 1) names.add(m[1]);
  }
  return [...names];
}

function mask(text) {
  if (text === null || text === undefined) return text;
  let s = String(text);
  const localUsernames = extractUsernames(s);
  s = s.replace(/([Cc]:[\\\/][Uu]sers[\\\/])[A-Za-z0-9_.-]+([\\\/])/g,
    (_, prefix, sep) => prefix + '<user>' + sep);
  s = s.replace(/(\/[Uu]sers\/)[A-Za-z0-9_.-]+\//g, '$1<user>/');
  s = s.replace(/(\/home\/)[A-Za-z0-9_.-]+\//g, '$1<user>/');
  s = s.replace(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g, '[이메일]');
  s = s.replace(/sk-[A-Za-z0-9_-]{20,}/g, '[가려짐]');
  s = s.replace(/ghp_[A-Za-z0-9_]{30,}/g, '[가려짐]');
  s = s.replace(/github_pat_[A-Za-z0-9_]{30,}/g, '[가려짐]');
  s = s.replace(/AKIA[A-Z0-9]{16}/g, '[가려짐]');
  // 로컬 + 전역 사용자명 → 부분 문자열, 대소문자 무시
  for (const name of new Set([...localUsernames, ..._globalUsernames])) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = s.replace(new RegExp(escaped, 'gi'), '<user>');
  }
  return s;
}

function maskDeep(val) {
  if (typeof val === 'string') return mask(val);
  if (Array.isArray(val))     return val.map(maskDeep);
  if (val && typeof val === 'object') {
    const out = {};
    for (const k of Object.keys(val)) out[k] = maskDeep(val[k]);
    return out;
  }
  return val;
}

// ── 내용 압축 ───────────────────────────────────────────────────────────────

const TRUNC_LEN = 150;

const COMMIT_RE  = /\[(?:[^\]]+)\s+([0-9a-f]{7,40})\]\s+(.+)/;
const COMMIT_RE2 = /^([0-9a-f]{7,40})\b.*?\s{2,}(.+)/;

function commitLines(text) {
  return (text || '').split('\n').filter(l => COMMIT_RE.test(l) || COMMIT_RE2.test(l)).join('\n');
}

function truncStr(s, len) {
  if (!s || s.length <= len) return s;
  return s.slice(0, len) + '…[생략]';
}

/** tool_result 블록을 압축한다. 커밋 해시 줄은 보존. */
function compressToolResult(block) {
  let raw = block.content;
  if (Array.isArray(raw)) raw = raw.map(c => c.text || '').join('\n');
  raw = raw || '';
  const cm = commitLines(raw);
  const head = truncStr(raw, TRUNC_LEN);
  const content = cm && !head.includes(cm) ? head + '\n' + cm : head;
  return { type: 'tool_result', tool_use_id: block.tool_use_id, content, is_error: block.is_error };
}

/** assistant 콘텐츠 블록을 압축한다. null 반환 시 버린다. */
function compressAssistantBlock(block) {
  if (block.type === 'text') {
    return { type: 'text', text: truncStr(block.text || '', TRUNC_LEN) };
  }
  if (block.type === 'tool_use') {
    const inp = Object.assign({}, block.input);
    if (block.name === 'Write')     inp.content    = truncStr(inp.content || '', TRUNC_LEN);
    if (block.name === 'Edit')      { inp.new_string = truncStr(inp.new_string || '', TRUNC_LEN); inp.old_string = truncStr(inp.old_string || '', TRUNC_LEN); }
    if (block.name === 'MultiEdit' && Array.isArray(inp.edits)) {
      inp.edits = inp.edits.map(e => Object.assign({}, e, {
        new_string: truncStr(e.new_string || '', TRUNC_LEN),
        old_string: truncStr(e.old_string || '', TRUNC_LEN),
      }));
    }
    return { type: 'tool_use', id: block.id, name: block.name, input: inp };
  }
  // thinking, server_tool_use 등 parser 가 사용하지 않는 블록은 버린다
  return null;
}

/** JSONL 엔트리 하나를 처리한다. null 반환 시 버린다. */
function processEntry(entry) {
  // compact_boundary 는 그대로 유지
  if (entry.type === 'system') {
    if (entry.subtype === 'compact_boundary') {
      return { type: 'system', subtype: 'compact_boundary', compactMetadata: entry.compactMetadata || null };
    }
    return null;
  }
  if (!['user', 'assistant'].includes(entry.type)) return null;

  const base = { type: entry.type, sessionId: entry.sessionId, timestamp: entry.timestamp };
  if (entry.isSidechain)       base.isSidechain = true;
  if (entry.isCompactSummary)  base.isCompactSummary = true;
  if (entry.isMeta)            base.isMeta = true;

  if (entry.type === 'user') {
    if (!entry.message) return null;
    let content = entry.message.content;
    if (typeof content === 'string') {
      // 프롬프트 텍스트: 완전 보존 (분류 정확도에 필수)
    } else if (Array.isArray(content)) {
      content = content.map(block => {
        if (block.type === 'tool_result') return compressToolResult(block);
        if (block.type === 'text') return { type: 'text', text: block.text };
        return block;
      });
    }
    return Object.assign(base, { message: { role: 'user', content } });
  }

  if (entry.type === 'assistant') {
    if (!entry.message) return null;
    const msg = entry.message;
    const content = Array.isArray(msg.content)
      ? msg.content.map(compressAssistantBlock).filter(b => b !== null)
      : msg.content;
    // usage 에서 parser.js 가 쓰는 4개 필드만 보존
    const u = msg.usage || {};
    const usage = {
      input_tokens:                u.input_tokens || 0,
      output_tokens:               u.output_tokens || 0,
      cache_creation_input_tokens: u.cache_creation_input_tokens || 0,
      cache_read_input_tokens:     u.cache_read_input_tokens || 0,
    };
    return Object.assign(base, {
      message: { id: msg.id, role: 'assistant', content, usage },
    });
  }

  return null;
}

// ── 파일 목록 로드 ──────────────────────────────────────────────────────────

if (!fs.existsSync(JSONL_DIR)) {
  console.error('세션 디렉터리를 찾을 수 없습니다:', JSONL_DIR);
  process.exit(1);
}

const files = fs.readdirSync(JSONL_DIR)
  .filter(f => f.endsWith('.jsonl'))
  .filter(f => {
    for (const id of _excludeIds) {
      if (f.startsWith(id)) return false;
    }
    return true;
  })
  .sort()
  .map(f => path.join(JSONL_DIR, f));
if (_excludeIds.size > 0) console.log('--exclude 세션:', [..._excludeIds].join(', '));

// 전역 사전 스캔: 모든 파일에서 경로 패턴으로 사용자명 추출
for (const f of files) {
  const raw = fs.readFileSync(f, 'utf8');
  for (const name of extractUsernames(raw)) _globalUsernames.add(name);
}
// --mask 옵션으로 지정한 이름 추가
for (const name of _cliMaskNames) _globalUsernames.add(name);
if (_cliMaskNames.size > 0) console.log('--mask 추가 이름:', [..._cliMaskNames].join(', '));

console.log('발견된 JSONL 파일:', files.length);
files.forEach(f => console.log(' ', path.basename(f), `(${(fs.statSync(f).size / 1024).toFixed(0)}KB)`));

// ── 처리 ────────────────────────────────────────────────────────────────────

const rawTexts    = [];   // 원본 JSONL 텍스트 (검증용)
const sampleLines = [];   // 출력 세션 배열

for (const f of files) {
  const text  = fs.readFileSync(f, 'utf8');
  rawTexts.push(text);
  const lines = text.split('\n').filter(l => l.trim());
  const out   = [];

  for (const line of lines) {
    try {
      const entry    = JSON.parse(line);
      const processed = processEntry(entry);
      if (!processed) continue;
      const masked   = maskDeep(processed);
      out.push(JSON.stringify(masked));
    } catch (_) { /* 깨진 줄 무시 */ }
  }
  sampleLines.push(out.join('\n'));
}

// ── 출력 ────────────────────────────────────────────────────────────────────

const jsContent = '// 실제 Claude Code 세션 기록 (민감 정보 가림, 내용 압축)\n' +
  '// scripts/make-sample.js 로 생성\n' +
  'window.SAMPLE_SESSIONS = ' + JSON.stringify(sampleLines, null, 2) + ';\n';

fs.writeFileSync(OUTPUT, jsContent, 'utf8');
const sizeMB = (fs.statSync(OUTPUT).size / 1024 / 1024).toFixed(2);
console.log('\n생성 완료:', OUTPUT);
console.log('파일 크기:', sizeMB, 'MB');

// ── 검증: 원본 vs 샘플 비교 ─────────────────────────────────────────────────

console.log('\n=== 검증: 원본 vs 샘플 ===');

// 브라우저 모듈을 Node 에서 로드
global.window = global;
global.document = { getElementById: () => null };
eval(fs.readFileSync(path.join(ROOT, 'js/parser.js'), 'utf8'));       // window.Parser
eval(fs.readFileSync(path.join(ROOT, 'js/classifier.js'), 'utf8'));   // window.Classifier
eval(fs.readFileSync(path.join(ROOT, 'js/diagnostics.js'), 'utf8')); // window.Diagnostics

function getStats(jsonlTexts) {
  let allTurns = [];
  for (const text of jsonlTexts) {
    const { entries } = window.Parser.parseJsonl(text);
    allTurns = allTurns.concat(window.Parser.buildTurns(entries));
  }
  allTurns.sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''));
  const classified = window.Classifier.classifyTurns(allTurns);
  const summary    = window.Parser.summarize(classified);
  const diag       = window.Diagnostics.diagnose(classified);

  const stageCounts = {};
  classified.forEach(t => { stageCounts[t.stage || '기타'] = (stageCounts[t.stage || '기타'] || 0) + 1; });

  const commitHashes = new Set();
  classified.forEach(t => (t.commits || []).forEach(c => commitHashes.add(c.hash)));

  const totalTokens = summary.tokens.input + summary.tokens.output +
    summary.tokens.cacheCreate + summary.tokens.cacheRead;

  return {
    turnCount:    classified.length,
    stageCounts,
    commitCount:  commitHashes.size,
    totalTokens,
    patterns:     diag.patterns.map(p => p.id).sort().join(', ') || '없음',
  };
}

const origStats   = getStats(rawTexts);
const sampleStats = getStats(sampleLines);

console.log('\n항목                   원본         샘플         일치');
console.log('─────────────────────────────────────────────────────');
function row(label, a, b) {
  const match = String(a) === String(b) ? '✓' : '✗ 불일치';
  console.log((label + '                       ').slice(0, 23) + String(a).padEnd(13) + String(b).padEnd(13) + match);
}
row('턴 수',           origStats.turnCount,   sampleStats.turnCount);
row('커밋 수',         origStats.commitCount, sampleStats.commitCount);
row('총 토큰',         origStats.totalTokens, sampleStats.totalTokens);
row('감지 패턴',       origStats.patterns,    sampleStats.patterns);

const origStages   = origStats.stageCounts;
const sampleStages = sampleStats.stageCounts;
const allStages    = new Set([...Object.keys(origStages), ...Object.keys(sampleStages)]);
for (const s of allStages) {
  row('  단계: ' + s, origStages[s] || 0, sampleStages[s] || 0);
}

// ── 개인 정보 검사 ──────────────────────────────────────────────────────────

console.log('\n=== 개인 정보 검사 ===');
const sampleText = fs.readFileSync(OUTPUT, 'utf8');

const checks = [
  { label: 'Windows 사용자명 (Users\\<name>)', re: /\\[Uu]sers\\(?!<user>)[A-Za-z0-9_.-]+\\/ },
  { label: 'C:\\Users\\ 경로',                  re: /C:\\Users\\(?!<user>)/ },
  { label: 'sk- API 키',                       re: /sk-[A-Za-z0-9_-]{20,}/ },
  { label: '이메일 주소',                       re: /(?<!<user>)[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/ },
];

let allClear = true;
for (const { label, re } of checks) {
  const matches = sampleText.match(new RegExp(re.source, 'g')) || [];
  const status  = matches.length === 0 ? '0개 ✓' : matches.length + '개 ✗';
  console.log(' ', label + ':', status);
  if (matches.length > 0) {
    allClear = false;
    matches.slice(0, 3).forEach(m => console.log('    발견:', m));
  }
}
console.log(allClear ? '\n개인 정보 검사 통과 ✓' : '\n개인 정보 검사 실패 ✗ — 위 항목을 확인하세요.');

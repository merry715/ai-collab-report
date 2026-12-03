(function () {
  'use strict';

  // ── 민감 정보 가리기 ────────────────────────────────────────────────────────

  function extractUsernames(text) {
    const names = new Set();
    const re = /(?:[Cc]:[\\\/][Uu]sers[\\\/]|\/[Uu]sers\/|\/home\/)([A-Za-z0-9_.-]+)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m[1] && m[1].length > 1) names.add(m[1]);
    }
    return [...names];
  }

  /**
   * 로컬 경로 사용자명, API 키, 이메일 주소를 가린다.
   * extraNames: 경로 패턴 외에 추가로 가릴 사용자명 배열
   */
  function mask(text, extraNames) {
    if (text === null || text === undefined) return text;
    let s = String(text);
    const usernames = extractUsernames(s);

    // Windows / Unix 경로에서 사용자명 제거 (원본 케이스·구분자 보존)
    s = s.replace(/([Cc]:[\\\/][Uu]sers[\\\/])[A-Za-z0-9_.-]+([\\\/])/g,
      (_, prefix, sep) => prefix + '<user>' + sep);
    s = s.replace(/(\/[Uu]sers\/)[A-Za-z0-9_.-]+\//g, '$1<user>/');
    s = s.replace(/(\/home\/)[A-Za-z0-9_.-]+\//g, '$1<user>/');

    // 이메일 (username 치환 전에 처리해 이중 가림 방지)
    s = s.replace(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g, '[이메일]');

    // API 키
    s = s.replace(/sk-[A-Za-z0-9_-]{20,}/g, '[가려짐]');
    s = s.replace(/ghp_[A-Za-z0-9_]{30,}/g, '[가려짐]');
    s = s.replace(/github_pat_[A-Za-z0-9_]{30,}/g, '[가려짐]');
    s = s.replace(/AKIA[A-Z0-9]{16}/g, '[가려짐]');

    // 경로 추출 사용자명 + 추가 지정 이름 → 부분 문자열, 대소문자 무시
    for (const name of new Set([...usernames, ...(extraNames || [])])) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      s = s.replace(new RegExp(escaped, 'gi'), '<user>');
    }

    return s;
  }

  /**
   * 모든 턴의 텍스트에서 경로 패턴으로 사용자명을 모은다.
   * toMarkdown/toHtml 첫 단계에서 한 번 호출해 extraNames 로 사용한다.
   */
  function extractAllUsernames(turns) {
    const names = new Set();
    function scan(val) {
      if (typeof val === 'string') {
        for (const n of extractUsernames(val)) names.add(n);
      } else if (Array.isArray(val)) {
        val.forEach(scan);
      } else if (val && typeof val === 'object') {
        Object.values(val).forEach(scan);
      }
    }
    (turns || []).forEach(t => {
      scan(t.promptText);
      scan(t.responseTexts);
      scan(t.editedFiles);
      scan(t.commits);
    });
    return [...names];
  }

  /**
   * 모든 턴의 커밋을 해시 기준으로 중복 제거한다. 같은 해시면 더 긴 메시지를 남긴다.
   */
  function dedupeCommits(turns) {
    const seen = new Map();
    const result = [];
    (turns || []).forEach(t => {
      (t.commits || []).forEach(c => {
        const existing = seen.get(c.hash);
        if (!existing) {
          const copy = { hash: c.hash, message: c.message };
          seen.set(c.hash, copy);
          result.push(copy);
        } else if (c.message && c.message.length > (existing.message || '').length) {
          existing.message = c.message;
        }
      });
    });
    return result;
  }

  // ── 헬퍼 ────────────────────────────────────────────────────────────────────

  const STAGE_NAMES = ['계획', '구현', '검증', '오류 수정', '기타'];
  const STAGE_COLOR = {
    '계획':     '#3b82f6',
    '구현':     '#16a34a',
    '검증':     '#7c3aed',
    '오류 수정': '#dc2626',
    '기타':     '#6b7280',
  };

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return isoDate(d) + ' ' +
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function formatTokens(n) {
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000)    return Math.round(n / 1000) + 'K';
    return String(n);
  }

  function truncate(text, len) {
    if (!text) return '';
    const s = String(text);
    return s.length <= len ? s : s.slice(0, len) + '…';
  }

  function esc(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ── toMarkdown ──────────────────────────────────────────────────────────────

  function isoDate(d) {
    if (!d) return '';
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  function toMarkdown(turns, diagResult, options) {
    const applyMask = !options || options.applyMask !== false;
    const extraNames = applyMask
      ? [...extractAllUsernames(turns), ...((options && options.extraMaskNames) || [])]
      : [];
    const m = text => applyMask ? mask(String(text || ''), extraNames) : String(text || '');

    const summary = window.Parser.summarize(turns);
    const allFiles = new Set();
    turns.forEach(t => { (t.editedFiles || []).forEach(f => allFiles.add(f)); });
    const allCommits = dedupeCommits(turns);
    const totalTokens = summary.tokens.input + summary.tokens.output +
                        summary.tokens.cacheCreate + summary.tokens.cacheRead;
    const counts = {};
    STAGE_NAMES.forEach(s => { counts[s] = 0; });
    turns.forEach(t => { counts[t.stage || '기타']++; });
    const total = turns.length || 1;

    const lines = [];

    lines.push('# AI 협업 과정 리포트');
    lines.push('');
    lines.push('> 이 파일은 AI 협업 과정 리포트 생성기로 자동 생성되었습니다.');
    lines.push('');

    // 요약
    lines.push('## 요약');
    lines.push('');
    const startD = summary.startTime ? new Date(summary.startTime) : null;
    const endD   = summary.endTime   ? new Date(summary.endTime)   : null;
    const period = startD
      ? isoDate(startD) + (endD && isoDate(endD) !== isoDate(startD) ? ' ~ ' + isoDate(endD) : '')
      : '알 수 없음';
    lines.push('| 항목 | 값 |');
    lines.push('|------|-----|');
    lines.push('| 기간 | ' + period + ' |');
    lines.push('| 세션 수 | ' + summary.sessionCount + ' |');
    lines.push('| 프롬프트 수 | ' + summary.promptCount + ' |');
    lines.push('| 수정 파일 수 | ' + allFiles.size + ' |');
    lines.push('| 커밋 수 | ' + allCommits.length + ' |');
    lines.push('| 총 토큰 | ' + formatTokens(totalTokens) +
      ' (입력 ' + formatTokens(summary.tokens.input) +
      ' / 출력 ' + formatTokens(summary.tokens.output) +
      ' / 캐시 ' + formatTokens(summary.tokens.cacheCreate + summary.tokens.cacheRead) + ') |');
    lines.push('');

    // 단계별 비율
    lines.push('## 단계별 비율');
    lines.push('');
    lines.push('| 단계 | 프롬프트 수 | 비율 |');
    lines.push('|------|------------|------|');
    STAGE_NAMES.forEach(s => {
      if (counts[s] > 0)
        lines.push('| ' + s + ' | ' + counts[s] + ' | ' + Math.round(counts[s] / total * 100) + '% |');
    });
    lines.push('');

    // 의사결정 지점
    const decisions = turns.filter(t => t.isDecision);
    if (decisions.length > 0) {
      lines.push('## 의사결정 지점');
      lines.push('');
      decisions.forEach((t, i) => {
        const idx = turns.indexOf(t);
        lines.push((i + 1) + '. **턴 #' + (idx + 1) + '** (' + formatTime(t.timestamp) + '): ' +
          m(truncate(t.promptText, 100)));
        lines.push('   - 근거: ' + t.decisionReason);
      });
      lines.push('');
    }

    // 타임라인
    lines.push('## 타임라인');
    lines.push('');
    turns.forEach((t, i) => {
      const stageLabel = (t.stage || '기타') + (t.stageModified ? ' ✏️' : '');
      const decBadge   = t.isDecision ? ' 🔀' : '';
      const prompt     = m(t.promptText || '');

      lines.push('### 턴 #' + (i + 1) + ' · ' + formatTime(t.timestamp) + ' · `' + stageLabel + '`' + decBadge);
      lines.push('');

      if (prompt.length > 200) {
        lines.push('<details>');
        lines.push('<summary>프롬프트 (펼치기)</summary>');
        lines.push('');
        lines.push(prompt);
        lines.push('');
        lines.push('</details>');
      } else {
        lines.push('**프롬프트:** ' + prompt);
      }
      lines.push('');

      const responseText = (t.responseTexts || []).join('\n');
      if (responseText) {
        lines.push('**응답 요약:** ' + m(truncate(responseText, 200)));
        lines.push('');
      }

      if (t.aiSummary) {
        lines.push('**AI 요약 (' + (t.aiSummaryModel || '') + ' 생성):** ' + m(t.aiSummary));
        lines.push('');
      }

      if (t.editedFiles && t.editedFiles.length > 0) {
        lines.push('**수정 파일:** ' + t.editedFiles.map(f => '`' + m(f) + '`').join(', '));
        lines.push('');
      }

      if (t.commits && t.commits.length > 0) {
        t.commits.forEach(c => {
          lines.push('**커밋:** `' + c.hash + '` ' + m(c.message));
        });
        lines.push('');
      }

      lines.push('**분류 근거:** ' + (t.stageReason || ''));
      if (t.stageModified) lines.push('_(직접 수정됨)_');
      lines.push('');
    });

    // 토큰 진단
    lines.push('## 토큰 진단');
    lines.push('');
    if (!diagResult || !diagResult.patterns || diagResult.patterns.length === 0) {
      lines.push('감지된 패턴 없음');
      lines.push('');
    } else {
      diagResult.patterns.forEach(p => {
        lines.push('### ' + p.id + ': ' + p.title);
        lines.push('');
        lines.push('- **근거:** ' + p.evidence);
        lines.push('- **제안:** ' + p.suggestion);
        lines.push('');
      });
    }

    return lines.join('\n');
  }

  // ── toHtml ──────────────────────────────────────────────────────────────────

  function buildStageSvgStr(turns) {
    const counts = {};
    STAGE_NAMES.forEach(s => { counts[s] = 0; });
    turns.forEach(t => { counts[t.stage || '기타']++; });
    const total = turns.length || 1;
    let rects = '';
    let x = 0;
    STAGE_NAMES.forEach(s => {
      const pct = counts[s] / total * 100;
      if (pct <= 0) return;
      rects += '<rect x="' + x.toFixed(2) + '%" y="0" width="' + pct.toFixed(2) + '%" height="32" fill="' + STAGE_COLOR[s] + '"/>';
      if (pct > 10) {
        rects += '<text x="' + (x + pct / 2).toFixed(2) + '%" y="20" text-anchor="middle" fill="#fff" font-size="11" font-family="sans-serif">' +
          s + ' ' + Math.round(pct) + '%</text>';
      }
      x += pct;
    });
    return '<svg width="100%" height="32" style="display:block;border-radius:4px;overflow:hidden">' + rects + '</svg>';
  }

  function toHtml(turns, diagResult, options) {
    const applyMask = !options || options.applyMask !== false;
    const extraNames = applyMask
      ? [...extractAllUsernames(turns), ...((options && options.extraMaskNames) || [])]
      : [];
    const m  = text => applyMask ? mask(String(text || ''), extraNames) : String(text || '');
    const me = text => esc(m(text));

    const summary = window.Parser.summarize(turns);
    const allFiles = new Set();
    turns.forEach(t => { (t.editedFiles || []).forEach(f => allFiles.add(f)); });
    const allCommits = dedupeCommits(turns);
    const totalTokens = summary.tokens.input + summary.tokens.output +
                        summary.tokens.cacheCreate + summary.tokens.cacheRead;
    const counts = {};
    STAGE_NAMES.forEach(s => { counts[s] = 0; });
    turns.forEach(t => { counts[t.stage || '기타']++; });
    const total = turns.length || 1;

    const sdObj  = summary.startTime ? new Date(summary.startTime) : null;
    const edObj  = summary.endTime   ? new Date(summary.endTime)   : null;
    const period = sdObj
      ? isoDate(sdObj) + (edObj && isoDate(edObj) !== isoDate(sdObj) ? ' ~ ' + isoDate(edObj) : '')
      : '알 수 없음';

    const stageRows = STAGE_NAMES
      .filter(s => counts[s] > 0)
      .map(s => '<tr><td style="color:' + STAGE_COLOR[s] + '">●</td><td>' + s + '</td><td>' + counts[s] + '</td><td>' + Math.round(counts[s] / total * 100) + '%</td></tr>')
      .join('');

    const turnsHtml = turns.map((t, i) => {
      const stageLabel   = t.stage || '기타';
      const col          = STAGE_COLOR[stageLabel] || '#6b7280';
      const modBadge     = t.stageModified ? ' &#x270F;&#xFE0F;' : '';
      const decBadge     = t.isDecision ? ' <span class="dec-badge">&#x1F500;</span>' : '';
      const promptFull   = me(t.promptText || '');
      const promptPreview = me(truncate(m(t.promptText || ''), 80));
      const respText     = (t.responseTexts || []).join('\n');
      const resp         = respText ? '<p><strong>응답 요약:</strong> ' + me(truncate(respText, 200)) + '</p>' : '';
      const aiSum        = t.aiSummary ? '<p><strong>AI 요약 (' + esc(t.aiSummaryModel || '') + ' 생성):</strong> <em>' + me(t.aiSummary) + '</em></p>' : '';
      const files        = t.editedFiles && t.editedFiles.length
        ? '<p><strong>수정 파일:</strong> ' + t.editedFiles.map(f => '<code>' + me(f) + '</code>').join(', ') + '</p>' : '';
      const commits      = t.commits && t.commits.length
        ? t.commits.map(c => '<p><strong>커밋:</strong> <code>' + esc(c.hash) + '</code> ' + me(c.message) + '</p>').join('') : '';
      const reason       = '<p class="reason"><strong>분류 근거:</strong> ' + esc(t.stageReason || '') +
        (t.stageModified ? ' <em>(직접 수정됨)</em>' : '') + '</p>';

      return '<div class="turn">' +
        '<div class="turn-hd">' +
          '<span class="tnum">#' + (i + 1) + '</span>' +
          '<span class="ttime">' + esc(formatTime(t.timestamp)) + '</span>' +
          '<span class="sbadge" style="background:' + col + '">' + esc(stageLabel) + modBadge + '</span>' + decBadge +
        '</div>' +
        '<details><summary><strong>프롬프트:</strong> ' + promptPreview + '</summary>' +
        '<pre>' + promptFull + '</pre></details>' +
        resp + aiSum + files + commits + reason +
        '</div>';
    }).join('\n');

    const patternsHtml = !diagResult || !diagResult.patterns || !diagResult.patterns.length
      ? '<p>감지된 패턴 없음</p>'
      : diagResult.patterns.map(p =>
          '<div class="pcard"><h3>' + esc(p.id) + ': ' + esc(p.title) + '</h3>' +
          '<p><strong>근거:</strong> ' + esc(p.evidence) + '</p>' +
          '<p><strong>제안:</strong> ' + esc(p.suggestion) + '</p></div>'
        ).join('\n');

    return '<!DOCTYPE html>\n<html lang="ko">\n<head>\n' +
      '<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n' +
      '<title>AI 협업 과정 리포트</title>\n<style>\n' +
      '*{box-sizing:border-box;margin:0;padding:0}\n' +
      'body{font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',sans-serif;font-size:14px;line-height:1.6;color:#1e293b;background:#f1f5f9;padding:1rem}\n' +
      '.wrap{max-width:900px;margin:0 auto}\n' +
      'h1{font-size:1.4rem;font-weight:700;margin-bottom:.25rem}\n' +
      'h2{font-size:1.1rem;font-weight:700;border-bottom:2px solid #e2e8f0;padding-bottom:.3rem;margin:1.5rem 0 .75rem}\n' +
      'h3{font-size:.95rem;margin:.4rem 0}\n' +
      'table{border-collapse:collapse;width:100%;max-width:520px}\n' +
      'th,td{padding:.35rem .65rem;border:1px solid #e2e8f0;font-size:13px}\n' +
      'th{background:#f8fafc;font-weight:600}\n' +
      '.turn{background:#fff;border:1px solid #e2e8f0;border-radius:6px;padding:.65rem .9rem;margin:.5rem 0}\n' +
      '.turn-hd{display:flex;align-items:center;gap:.4rem;margin-bottom:.4rem;flex-wrap:wrap}\n' +
      '.tnum{font-weight:700;color:#94a3b8;font-size:.85rem}\n' +
      '.ttime{color:#94a3b8;font-size:.8rem}\n' +
      '.sbadge{color:#fff;padding:1px 7px;border-radius:10px;font-size:.75rem}\n' +
      '.dec-badge{color:#f59e0b;font-size:.85rem}\n' +
      'details summary{cursor:pointer;user-select:none;padding:.2rem 0}\n' +
      'pre{white-space:pre-wrap;background:#f8fafc;padding:.5rem;border-radius:4px;margin:.4rem 0;font-size:12px;overflow:auto;max-height:300px}\n' +
      'code{background:#f1f5f9;border:1px solid #e2e8f0;border-radius:3px;padding:1px 4px;font-size:.8rem}\n' +
      '.reason{color:#64748b;font-size:.8rem;margin-top:.3rem}\n' +
      '.pcard{background:#fff;border:1px solid #e2e8f0;border-radius:6px;padding:.65rem .9rem;margin:.4rem 0}\n' +
      'p{margin:.3rem 0}\n' +
      '.svg-wrap{margin:.5rem 0}\n' +
      'footer{text-align:center;color:#94a3b8;font-size:.75rem;margin-top:2rem;padding-top:1rem;border-top:1px solid #e2e8f0}\n' +
      '</style>\n</head>\n<body>\n<div class="wrap">\n' +
      '<h1>AI 협업 과정 리포트</h1>\n' +
      '<p style="color:#64748b;font-size:.85rem">AI 협업 과정 리포트 생성기로 자동 생성</p>\n' +
      '<h2>요약</h2>\n' +
      '<table><thead><tr><th>항목</th><th>값</th></tr></thead><tbody>\n' +
      '<tr><td>기간</td><td>' + esc(period) + '</td></tr>\n' +
      '<tr><td>세션 수</td><td>' + summary.sessionCount + '</td></tr>\n' +
      '<tr><td>프롬프트 수</td><td>' + summary.promptCount + '</td></tr>\n' +
      '<tr><td>수정 파일 수</td><td>' + allFiles.size + '</td></tr>\n' +
      '<tr><td>커밋 수</td><td>' + allCommits.length + '</td></tr>\n' +
      '<tr><td>총 토큰</td><td>' + formatTokens(totalTokens) +
        ' (입력 ' + formatTokens(summary.tokens.input) +
        ' / 출력 ' + formatTokens(summary.tokens.output) +
        ' / 캐시 ' + formatTokens(summary.tokens.cacheCreate + summary.tokens.cacheRead) + ')</td></tr>\n' +
      '</tbody></table>\n' +
      '<h2>단계별 비율</h2>\n' +
      '<div class="svg-wrap">' + buildStageSvgStr(turns) + '</div>\n' +
      '<table><thead><tr><th></th><th>단계</th><th>수</th><th>비율</th></tr></thead><tbody>' + stageRows + '</tbody></table>\n' +
      '<h2>타임라인</h2>\n' + turnsHtml + '\n' +
      '<h2>토큰 진단</h2>\n' + patternsHtml + '\n' +
      '<footer>AI 협업 과정 리포트 생성기 · 브라우저에서 처리, 외부 전송 없음</footer>\n' +
      '</div>\n</body>\n</html>';
  }

  window.Exporter = { mask, extractAllUsernames, dedupeCommits, toMarkdown, toHtml };
})();

(function () {
  'use strict';

  // ── 셸 도구 목록 ───────────────────────────────────────────────────────────
  const SHELL_TOOLS = ['Bash', 'PowerShell'];

  // ── 요청 동사 (position-based, 텍스트에서 가장 먼저 나타나는 동사로 단계 결정) ────
  const REQUEST_VERB_RULES = [
    {
      stage: '구현',
      verbs: ['만들어', '추가해', '구현해', '작성해', '넣어', '진행해', '마무리해', '완성해'],
      engRe: null,
    },
    {
      stage: '검증',
      verbs: ['점검해', '확인해', '분석해', '검사해', '테스트해', '실행해'],
      engRe: /\btest\b/i,
    },
    {
      stage: '오류 수정',
      verbs: ['고쳐', '수정해', '바꿔', '바꾸', '반영해', '해결해'],
      engRe: /\b(error|fix|bug)\b/i,
    },
    {
      stage: '계획',
      verbs: ['추천해', '설계해', '어떻게'],
      engRe: null,
    },
  ];

  // ── 승인 표현 ("응 진행해", "좋아 계속해" 등) → 기타 ────────────────────
  const APPROVAL_ONLY_RE = /^(응|네|예|좋아|알겠어|오케이|ok|ㅇㅋ)[,.]?\s*(진행해\s*줘?[.!]?|계속해\s*줘?[.!]?|마무리해\s*줘?[.!]?|완성해\s*줘?[.!]?)?$/i;

  // ── 미래 의도 표현 → 계획 (첫 문장에서만 적용) ─────────────────────────
  // "만들 거야", "하려고 해", "할 예정" 같은 의도 표현
  const INTENTION_RE = /[가-힣]+\s*(거야|려고\s*해|할\s*예정|하려\s*함)/;

  // ── 문서 대상 (README, CHANGELOG, docs/*.md) → 기타 ────────────────────────
  // 동사가 있는 문장 안에서만 체크
  const DOC_TARGET_RE = /README(?:\.md)?|CHANGELOG(?:\.md)?|docs\/[^\s]+\.md/i;

  // ── 의사결정 지점 키워드 ────────────────────────────────────────────────────
  const DECISION_KEYWORDS = ['아니', '대신', '말고', '다시', '취소', '되돌려'];

  // ── git reset/revert/checkout 패턴 ─────────────────────────────────────────
  const DECISION_GIT_RE = /git\s+(reset|revert|checkout)\b/;

  // ── 발견 표현 ("~해 보니", "~봤더니", "~보니까") — 이 뒤에 오는 동사는 요청 아님 ──
  const DISCOVERY_AFTER_RE = /^\s*(?:보[니면]|봤더니|보니까)/;

  // ── 커밋/푸시 직접 요청 패턴 ────────────────────────────────────────────────
  const COMMIT_PUSH_REQUEST_RE = /(?:커밋(?:\s*하고\s*)?푸시해|커밋\s*해|푸시\s*해)\s*줘/;

  // ── 오류 신호 (prevHadShellError 보조 조건) ──────────────────────────────
  const ERROR_SIGNAL_RE = /실패|오류|에러|안\s*돼|틀려|깨져/;

  // ── 검토 표현 / 수정 요청 (방향 전환 감지) ──────────────────────────────
  const REVIEW_EXPR_RE = /보니|봤더니|확인했|확인해\s*보|결과|분석/;
  const REVIEW_FIX_RE  = /고쳐|수정해|바꿔|고칠|남았/;

  // ── 커밋 해시 추출 ──────────────────────────────────────────────────────────
  const COMMIT_HASH_RE  = /\[(?:[^\]]+)\s+([0-9a-f]{7,40})\]\s+(.+)/;
  const COMMIT_HASH_RE2 = /^([0-9a-f]{7,40})\b.*?\s{2,}(.+)/;

  // ── 헬퍼 ────────────────────────────────────────────────────────────────────

  // 영어 키워드 검사 전 파일 경로·백틱 코드 제거 (경로 속 단어 오탐 방지)
  function stripPathsAndCode(text) {
    return text
      .replace(/`[^`\n]*`/g, ' ')               // `코드 블록` → 공백
      .replace(/\S*\/\S+/g, ' ')                // slash/path 토큰 → 공백
      .replace(/\b\w[\w.-]*\.\w{1,6}\b/g, ' '); // file.ext 형태 → 공백
  }

  // 단순 포함 체크 (한국어 키워드용, 의사결정 감지에서 사용)
  function containsKeyword(text, keywords) {
    const lower = text.toLowerCase();
    return keywords.some(kw => lower.includes(kw.toLowerCase()));
  }

  // "." 뒤에 공백이 오거나, !, ?, 줄바꿈을 문장 경계로 본다.
  // "README.md", "docs/PRD.md" 같은 파일명 내부 점은 경계로 보지 않는다.
  const SENT_BOUNDARY_RE = /[!?。\n]|\.\s/;
  const SENT_SPLIT_RE = /[!?。\n]+|\.\s+/;

  function extractFirstSentence(text) {
    const idx = text.search(SENT_BOUNDARY_RE);
    return idx >= 2 ? text.slice(0, idx).trim() : text.slice(0, 200).trim();
  }

  function findSentenceWithVerb(text, verb) {
    const sents = text.split(SENT_SPLIT_RE);
    for (const s of sents) {
      if (s.includes(verb)) return s;
    }
    return text;
  }

  /**
   * 텍스트에서 가장 앞에 나타나는 요청 동사를 찾는다.
   * 한국어: indexOf, 영어: 단어 경계(\b) 정규식
   * @returns {{ stage, verb } | null}
   */
  function findFirstRequestVerb(text) {
    let earliest = { pos: Infinity, stage: null, verb: null };
    for (const rule of REQUEST_VERB_RULES) {
      for (const verb of rule.verbs) {
        let searchFrom = 0;
        while (true) {
          const pos = text.indexOf(verb, searchFrom);
          if (pos === -1) break;
          if (DISCOVERY_AFTER_RE.test(text.slice(pos + verb.length))) {
            searchFrom = pos + verb.length;
            continue;
          }
          if (pos < earliest.pos) earliest = { pos, stage: rule.stage, verb };
          break;
        }
      }
      if (rule.engRe) {
        const textForEng = stripPathsAndCode(text);
        const m = rule.engRe.exec(textForEng);
        if (m && m.index < earliest.pos) {
          earliest = { pos: m.index, stage: rule.stage, verb: m[0] };
        }
      }
    }
    return earliest.stage ? { stage: earliest.stage, verb: earliest.verb } : null;
  }

  function extractEditedFiles(tools) {
    const fileSet = new Set();
    for (const tool of tools) {
      if (['Edit', 'Write', 'MultiEdit'].includes(tool.name)) {
        const fp = tool.input && (tool.input.file_path || tool.input.filePath);
        if (fp) fileSet.add(fp);
        if (tool.input && Array.isArray(tool.input.edits)) {
          for (const e of tool.input.edits) {
            if (e.file_path) fileSet.add(e.file_path);
          }
        }
      }
    }
    return [...fileSet];
  }

  function hasShellExec(tools) {
    return tools.some(t => SHELL_TOOLS.includes(t.name));
  }

  function extractCommits(tools, toolResults, userCommands) {
    const commits = [];
    const seenHashes = new Map();

    function pushCommit(hash, message) {
      const existing = seenHashes.get(hash);
      if (!existing) {
        const c = { hash, message };
        seenHashes.set(hash, c);
        commits.push(c);
      } else if (message && message.length > (existing.message || '').length) {
        existing.message = message;
      }
    }

    function parseLines(text) {
      for (const line of text.split('\n')) {
        let m = line.match(COMMIT_HASH_RE);
        if (m) { pushCommit(m[1], m[2].trim()); continue; }
        m = line.match(COMMIT_HASH_RE2);
        if (m) { pushCommit(m[1], m[2].trim()); }
      }
    }

    for (const tool of tools) {
      if (!SHELL_TOOLS.includes(tool.name)) continue;
      const cmd = (tool.input && (tool.input.command || tool.input.cmd)) || '';
      if (!cmd.includes('git commit')) continue;
      const result = toolResults.find(r => r.toolUseId === tool.id);
      if (result) parseLines(result.content);
    }

    for (const uc of (userCommands || [])) {
      if (!uc.command.includes('git commit')) continue;
      if (uc.output) parseLines(uc.output);
    }

    return commits;
  }

  function detectDecision(turn, prevTurn) {
    const reasons = [];
    const text = turn.promptText;

    // 방향 전환 키워드: 첫 문장에서만
    const firstSent = extractFirstSentence(text).toLowerCase();
    const matched = DECISION_KEYWORDS.filter(kw => firstSent.includes(kw.toLowerCase()));
    if (matched.length > 0) {
      reasons.push("방향 전환 표현 " + matched.map(k => "'" + k + "'").join(', '));
    }

    // 검토 후 수정 패턴: 앞 두 문장
    const twoSents = text.split(SENT_SPLIT_RE).slice(0, 2).join(' ');
    if (REVIEW_EXPR_RE.test(twoSents) && REVIEW_FIX_RE.test(twoSents)) {
      reasons.push('검토 후 수정 요청');
    }

    if (prevTurn && prevTurn.interrupted) {
      reasons.push('직전 턴 중단');
    }
    for (const tool of turn.tools) {
      if (SHELL_TOOLS.includes(tool.name)) {
        const cmd = (tool.input && (tool.input.command || tool.input.cmd)) || '';
        const m = DECISION_GIT_RE.exec(cmd);
        if (m) {
          reasons.push('git ' + m[1] + ' 명령');
          break;
        }
      }
    }

    return {
      isDecision: reasons.length > 0,
      decisionReason: reasons.join(' + ') || '',
    };
  }

  function classifyStage(turn, prevTurn, editedFiles) {
    const text = turn.promptText;
    const firstSentence = extractFirstSentence(text);
    const hasEdits = editedFiles.length > 0;
    const hasShell = hasShellExec(turn.tools);

    // 직전 턴 셸 명령 실패 여부 (Read/Edit 실패는 무시)
    let prevHadShellError = false;
    if (prevTurn) {
      const shellToolIds = new Set(
        prevTurn.tools.filter(t => SHELL_TOOLS.includes(t.name)).map(t => t.id)
      );
      prevHadShellError = prevTurn.toolResults.some(
        r => r.isError && shellToolIds.has(r.toolUseId)
      );
    }

    // 미래 의도 표현 → 계획 (첫 문장에서만)
    const intentionMatch = INTENTION_RE.exec(firstSentence);
    if (intentionMatch) {
      return { stage: '계획', stageReason: '미래 의도 표현 "' + intentionMatch[0].trim() + '"' };
    }

    // 첫 문장에서 먼저 요청 동사 탐색, 없으면 전체에서
    let verbResult = findFirstRequestVerb(firstSentence);
    let verbFromFirst = !!verbResult;
    if (!verbResult) verbResult = findFirstRequestVerb(text);

    if (verbResult) {
      // 승인 표현("응 진행해") → 기타
      if (APPROVAL_ONLY_RE.test(firstSentence.trim())) {
        return { stage: '기타', stageReason: '승인 표현 (단순 동의)' };
      }

      // 문서 대상 체크: 동사가 있는 문장 안에서만
      const verbSentence = findSentenceWithVerb(text, verbResult.verb);
      const docMatch = DOC_TARGET_RE.exec(verbSentence);
      if (docMatch && verbResult.verb !== '구현해') {
        return { stage: '기타', stageReason: '문서 내용 정리 (대상: ' + docMatch[0] + ')' };
      }

      return { stage: verbResult.stage, stageReason: '요청 동사 "' + verbResult.verb + '"' };
    }

    // 동사 없을 때: 셸 명령 실패 + 오류 표현 → 오류 수정
    if (prevHadShellError && ERROR_SIGNAL_RE.test(text)) {
      return { stage: '오류 수정', stageReason: '직전 턴 셸 명령 실패(is_error) + 오류 표현' };
    }

    // 커밋/푸시 직접 요청 → 기타
    if (COMMIT_PUSH_REQUEST_RE.test(text)) {
      return { stage: '기타', stageReason: '커밋/푸시 요청' };
    }

    // 행동 신호 fallback
    if (hasEdits) {
      return { stage: '구현', stageReason: 'Edit/Write 파일 수정' };
    }
    if (hasShell && !hasEdits) {
      return { stage: '검증', stageReason: '실행 명령만 있고 파일 수정 없음' };
    }

    return { stage: '기타', stageReason: '해당 규칙 없음' };
  }

  // ── 공개 API ────────────────────────────────────────────────────────────────

  function classifyTurns(turns) {
    return turns.map((turn, i) => {
      const prevTurn = i > 0 ? turns[i - 1] : null;
      const editedFiles = extractEditedFiles(turn.tools);
      const commits = extractCommits(turn.tools, turn.toolResults, turn.userCommands);
      const { stage, stageReason } = classifyStage(turn, prevTurn, editedFiles);
      const { isDecision, decisionReason } = detectDecision(turn, prevTurn);

      return Object.assign({}, turn, {
        stage,
        stageReason,
        editedFiles,
        commits,
        isDecision,
        decisionReason,
      });
    });
  }

  window.Classifier = { classifyTurns };
})();

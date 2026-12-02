(function () {
  'use strict';

  // ── 요청 동사 (position-based, 텍스트에서 가장 먼저 나타나는 동사로 단계 결정) ────
  const REQUEST_VERB_RULES = [
    {
      stage: '구현',
      verbs: ['만들어', '추가해', '구현해', '작성해', '넣어'],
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

  // ── 미래 의도 표현 → 계획 ────────────────────────────────────────────────────
  // "만들 거야", "하려고 해", "할 예정" 같은 의도 표현
  const INTENTION_RE = /[가-힣]+\s*(거야|려고\s*해|할\s*예정|하려\s*함)/;

  // ── 문서 대상 (README, CHANGELOG, docs/*.md) → 기타 ────────────────────────
  // 예외: 동사가 "구현해"이면 구현으로 유지
  const DOC_TARGET_RE = /README(?:\.md)?|CHANGELOG(?:\.md)?|docs\/[^\s]+\.md/i;

  // ── 의사결정 지점 키워드 ────────────────────────────────────────────────────
  const DECISION_KEYWORDS = ['아니', '대신', '말고', '다시', '취소', '되돌려'];

  // ── git reset/revert/checkout 패턴 ─────────────────────────────────────────
  const DECISION_GIT_RE = /git\s+(reset|revert|checkout)\b/;

  // ── 커밋 해시 추출 ──────────────────────────────────────────────────────────
  const COMMIT_HASH_RE  = /\[(?:[^\]]+)\s+([0-9a-f]{7,40})\]\s+(.+)/;
  const COMMIT_HASH_RE2 = /^([0-9a-f]{7,40})\b.*?\s{2,}(.+)/;

  // ── 헬퍼 ────────────────────────────────────────────────────────────────────

  // 단순 포함 체크 (한국어 키워드용, 의사결정 감지에서 사용)
  function containsKeyword(text, keywords) {
    const lower = text.toLowerCase();
    return keywords.some(kw => lower.includes(kw.toLowerCase()));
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
        const pos = text.indexOf(verb);
        if (pos !== -1 && pos < earliest.pos) {
          earliest = { pos, stage: rule.stage, verb };
        }
      }
      if (rule.engRe) {
        const m = rule.engRe.exec(text);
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

  function hasBashExec(tools) {
    return tools.some(t => t.name === 'Bash');
  }

  function extractCommits(tools, toolResults, userCommands) {
    const commits = [];
    const seenHashes = new Set();

    function pushCommit(hash, message) {
      if (!seenHashes.has(hash)) {
        seenHashes.add(hash);
        commits.push({ hash, message });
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
      if (tool.name !== 'Bash') continue;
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

    if (containsKeyword(turn.promptText, DECISION_KEYWORDS)) {
      reasons.push('방향 전환 키워드 감지');
    }
    if (prevTurn && prevTurn.interrupted) {
      reasons.push('직전 턴 중단(interrupted)');
    }
    for (const tool of turn.tools) {
      if (tool.name === 'Bash') {
        const cmd = (tool.input && (tool.input.command || tool.input.cmd)) || '';
        if (DECISION_GIT_RE.test(cmd)) {
          reasons.push('git reset/revert/checkout 명령');
          break;
        }
      }
    }

    return {
      isDecision: reasons.length > 0,
      decisionReason: reasons.join('; ') || '',
    };
  }

  function classifyStage(turn, prevTurn, editedFiles) {
    const text = turn.promptText;
    const hasEdits = editedFiles.length > 0;
    const hasBash = hasBashExec(turn.tools);
    const prevHadError = prevTurn
      ? prevTurn.toolResults.some(r => r.isError)
      : false;

    // 행동 신호: 직전 턴 명령 실패 → 오류 수정 (최우선)
    if (prevHadError) {
      return { stage: '오류 수정', stageReason: '직전 턴 명령 실패(is_error)' };
    }

    // 미래 의도 표현 → 계획 ("만들 거야", "하려고 해" 등)
    const intentionMatch = INTENTION_RE.exec(text);
    if (intentionMatch) {
      return { stage: '계획', stageReason: '미래 의도 표현 "' + intentionMatch[0].trim() + '"' };
    }

    // 가장 앞에 나타나는 요청 동사로 단계 결정
    const verbResult = findFirstRequestVerb(text);

    if (verbResult) {
      // 문서 대상(README.md 등) + 동사 ≠ "구현해" → 기타 (문서 정리)
      const docMatch = DOC_TARGET_RE.exec(text);
      if (docMatch && verbResult.verb !== '구현해') {
        return { stage: '기타', stageReason: '문서 내용 정리 (대상: ' + docMatch[0] + ')' };
      }
      return { stage: verbResult.stage, stageReason: '요청 동사 "' + verbResult.verb + '"' };
    }

    // 행동 신호 (동사 없을 때 fallback)
    if (hasEdits) {
      return { stage: '구현', stageReason: 'Edit/Write 파일 수정' };
    }
    if (hasBash && !hasEdits) {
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

(function () {
  'use strict';

  // ── 단계 분류 키워드 ────────────────────────────────────────────────────────
  const STAGE_RULES = [
    {
      stage: '오류 수정',
      keywords: ['오류', '에러', '안 돼', '안돼', '고쳐', '버그', '실패', 'error', 'fix'],
      // 행동 신호: 직전 턴에 is_error 있음 (classifier 단계에서 판단)
    },
    {
      stage: '검증',
      keywords: ['테스트', '확인', '실행해', '검증', 'test'],
      // 행동 신호: 파일 수정 없이 실행 명령만 있음
    },
    {
      stage: '계획',
      keywords: ['PRD', '계획', '설계', '구조', '추천', '어떻게'],
      // 행동 신호: 파일 수정 없음
    },
    {
      stage: '구현',
      keywords: ['만들어', '추가', '구현', '작성', '기능'],
      // 행동 신호: Edit·Write로 파일 수정함
    },
  ];

  // ── 의사결정 지점 키워드 ────────────────────────────────────────────────────
  const DECISION_KEYWORDS = ['아니', '대신', '말고', '다시', '취소', '되돌려'];

  // ── git reset/revert/checkout 패턴 ─────────────────────────────────────────
  const DECISION_GIT_RE = /git\s+(reset|revert|checkout)\b/;

  // ── 커밋 해시 추출 ──────────────────────────────────────────────────────────
  // "abc1234 (HEAD ...) message" 또는 "[branch abc1234] message"
  const COMMIT_HASH_RE = /\[(?:[^\]]+)\s+([0-9a-f]{7,40})\]\s+(.+)/;
  const COMMIT_HASH_RE2 = /^([0-9a-f]{7,40})\b.*?\s{2,}(.+)/;

  // ── 헬퍼 ────────────────────────────────────────────────────────────────────

  function containsKeyword(text, keywords) {
    const lower = text.toLowerCase();
    return keywords.some(kw => lower.includes(kw.toLowerCase()));
  }

  function extractEditedFiles(tools) {
    const fileSet = new Set();
    for (const tool of tools) {
      if (['Edit', 'Write', 'MultiEdit'].includes(tool.name)) {
        const fp = tool.input && (tool.input.file_path || tool.input.filePath);
        if (fp) fileSet.add(fp);
        // MultiEdit: tool.input.edits[].file_path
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

    // Commits from AI-run Bash tools
    for (const tool of tools) {
      if (tool.name !== 'Bash') continue;
      const cmd = (tool.input && (tool.input.command || tool.input.cmd)) || '';
      if (!cmd.includes('git commit')) continue;
      const result = toolResults.find(r => r.toolUseId === tool.id);
      if (result) parseLines(result.content);
    }

    // Commits from user-typed git commit commands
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

    // 1. 오류 수정
    if (containsKeyword(text, STAGE_RULES[0].keywords) || prevHadError) {
      const kw = containsKeyword(text, STAGE_RULES[0].keywords);
      const reason = [kw && '오류 관련 키워드', prevHadError && '직전 턴 명령 실패(is_error)']
        .filter(Boolean).join(' + ');
      return { stage: '오류 수정', stageReason: reason };
    }

    // 2. 검증
    if (containsKeyword(text, STAGE_RULES[1].keywords) && !hasEdits) {
      return { stage: '검증', stageReason: '검증 키워드 + 파일 수정 없음' };
    }
    if (hasBash && !hasEdits && !containsKeyword(text, STAGE_RULES[2].keywords) && !containsKeyword(text, STAGE_RULES[3].keywords)) {
      return { stage: '검증', stageReason: '실행 명령만 있고 파일 수정 없음' };
    }

    // 3. 계획
    if (containsKeyword(text, STAGE_RULES[2].keywords) && !hasEdits) {
      return { stage: '계획', stageReason: '계획 키워드 + 파일 수정 없음' };
    }

    // 4. 구현
    if (containsKeyword(text, STAGE_RULES[3].keywords) || hasEdits) {
      const kw = containsKeyword(text, STAGE_RULES[3].keywords);
      const reason = [kw && '구현 키워드', hasEdits && 'Edit/Write 파일 수정']
        .filter(Boolean).join(' + ');
      return { stage: '구현', stageReason: reason };
    }

    // 5. 기타
    return { stage: '기타', stageReason: '해당 규칙 없음' };
  }

  // ── 공개 API ────────────────────────────────────────────────────────────────

  /**
   * Annotate each turn with stage, stageReason, editedFiles, commits,
   * isDecision, decisionReason.
   * Returns a new array (original turns are not mutated).
   */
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

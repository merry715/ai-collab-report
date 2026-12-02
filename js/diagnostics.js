(function () {
  'use strict';

  // ── 기준값 상수 ──────────────────────────────────────────────────────────────
  var CONTEXT_GROWTH_RATIO   = 5;    // 패턴1(비압축): 세션 기준 대비 N배 이상
  var SHORT_PROMPT_CHARS     = 20;   // 패턴2: 짧은 프롬프트 기준 (자)
  var SHORT_PROMPT_TOP_PCT   = 0.10; // 패턴2: 컨텍스트 상위 N%
  var SHORT_PROMPT_MIN_TURNS = 5;    // 패턴2: 세션 턴 수 미만이면 건너뜀 (소규모 세션 오탐 방지)
  var STAGE_SWITCH_LIMIT     = 4;    // 패턴3: 단계 전환 N회 초과
  var READ_REPEAT_LIMIT      = 3;    // 패턴4: 같은 (파일, offset, limit) 범위 읽기 N회 초과
  var ERROR_STREAK_LIMIT     = 3;    // 패턴5: 오류 수정 연속 N회 초과

  // ── 세션 경계 계산 ───────────────────────────────────────────────────────────

  function groupBySession(turns) {
    var sessions = [];
    var current = null;
    for (var i = 0; i < turns.length; i++) {
      var t = turns[i];
      var sid = t.sessionId || '__unknown__';
      if (!current || current.sessionId !== sid) {
        current = { sessionId: sid, turns: [], startIndex: i };
        sessions.push(current);
      }
      current.turns.push({ turn: t, globalIndex: i });
    }
    return sessions;
  }

  // ── 패턴 감지 헬퍼 ──────────────────────────────────────────────────────────

  // P1-a: 자동 압축(compact_boundary) 발생 감지
  // P1-b: 압축 없는 세션에서 컨텍스트 5배 이상 증가
  function detectP1(sessions) {
    var hits = [];
    for (var si = 0; si < sessions.length; si++) {
      var sess = sessions[si];
      var stTurns = sess.turns;

      // P1-a: compact 이벤트 직접 감지
      for (var i = 0; i < stTurns.length; i++) {
        var item = stTurns[i];
        var t = item.turn;
        if (t.compacted) {
          hits.push({
            globalIndex: item.globalIndex,
            isCompact: true,
            preTokens: t.compactInfo ? (t.compactInfo.preTokens || 0) : null,
            postTokens: t.compactInfo ? (t.compactInfo.postTokens || 0) : null,
          });
        }
      }

      // P1-b: 압축이 없는 세션에서 5배 성장 감지
      var hasCompact = stTurns.some(function (it) { return it.turn.compacted; });
      if (hasCompact) continue; // 압축 세션은 P1-a로만 처리

      if (stTurns.length < 2) continue;
      var baseline = null;
      for (var j = 0; j < stTurns.length; j++) {
        var jItem = stTurns[j];
        var ctx = jItem.turn.peakContext || 0;
        if (baseline === null && ctx > 0) {
          baseline = ctx;
          continue;
        }
        if (baseline !== null && ctx >= baseline * CONTEXT_GROWTH_RATIO) {
          hits.push({
            globalIndex: jItem.globalIndex,
            isCompact: false,
            baseline: baseline,
            ctx: ctx,
          });
          baseline = ctx;
        }
      }
    }
    return hits;
  }

  function detectP2(sessions) {
    var hits = [];
    for (var si = 0; si < sessions.length; si++) {
      var sess = sessions[si];
      var stTurns = sess.turns;
      if (stTurns.length < SHORT_PROMPT_MIN_TURNS) continue;

      var segments = [];
      var seg = [];
      for (var i = 0; i < stTurns.length; i++) {
        if (stTurns[i].turn.compacted && seg.length > 0) {
          segments.push(seg);
          seg = [];
        }
        seg.push(stTurns[i]);
      }
      if (seg.length) segments.push(seg);

      for (var s = 0; s < segments.length; s++) {
        var items = segments[s];
        if (items.length < SHORT_PROMPT_MIN_TURNS) continue;
        var ctxValues = items.map(function (it) { return it.turn.peakContext || 0; }).sort(function (a, b) { return a - b; });
        var threshold = ctxValues[Math.floor(ctxValues.length * (1 - SHORT_PROMPT_TOP_PCT))];
        if (!threshold) continue;
        for (var i = 0; i < items.length; i++) {
          var item = items[i];
          var t = item.turn;
          var plen = (t.promptText || '').trim().length;
          if (plen > 0 && plen <= SHORT_PROMPT_CHARS && (t.peakContext || 0) >= threshold) {
            hits.push({ globalIndex: item.globalIndex, promptLen: plen, ctx: t.peakContext, threshold: threshold });
          }
        }
      }
    }
    return hits;
  }

  function detectP3(sessions) {
    var hits = [];
    for (var si = 0; si < sessions.length; si++) {
      var sess = sessions[si];
      var stTurns = sess.turns;
      var switches = 0;
      var prevStage = null;
      var switchIndexes = [];
      for (var i = 0; i < stTurns.length; i++) {
        var item = stTurns[i];
        var stage = item.turn.stage || '기타';
        if (prevStage !== null && stage !== prevStage) {
          switches++;
          switchIndexes.push(item.globalIndex);
        }
        prevStage = stage;
      }
      if (switches > STAGE_SWITCH_LIMIT) {
        hits.push({ sessionId: sess.sessionId, switches: switches, switchIndexes: switchIndexes });
      }
    }
    return hits;
  }

  // P4: 같은 (file, offset, limit) 범위를 세션 내에서 반복 읽기
  function detectP4(sessions) {
    var hits = [];
    for (var si = 0; si < sessions.length; si++) {
      var sess = sessions[si];
      // rangeMap: key → { fp, off, lim, count, turnIndexes }
      var rangeMap = {};
      for (var i = 0; i < sess.turns.length; i++) {
        var item = sess.turns[i];
        var t = item.turn;
        (t.tools || []).forEach(function (tool) {
          if (tool.name === 'Read' && tool.input && tool.input.file_path) {
            var fp = tool.input.file_path;
            var off = tool.input.offset !== undefined ? String(tool.input.offset) : '';
            var lim = tool.input.limit  !== undefined ? String(tool.input.limit)  : '';
            var key = fp + '\x00' + off + '\x00' + lim;
            if (!rangeMap[key]) {
              rangeMap[key] = { fp: fp, off: off, lim: lim, count: 0, turnIndexes: [] };
            }
            rangeMap[key].count++;
            if (rangeMap[key].turnIndexes.indexOf(item.globalIndex) < 0) {
              rangeMap[key].turnIndexes.push(item.globalIndex);
            }
          }
        });
      }
      for (var key in rangeMap) {
        var entry = rangeMap[key];
        if (entry.count > READ_REPEAT_LIMIT) {
          hits.push({
            file: entry.fp,
            off: entry.off,
            lim: entry.lim,
            count: entry.count,
            turnIndexes: entry.turnIndexes,
          });
        }
      }
    }
    return hits;
  }

  function detectP5(sessions) {
    var hits = [];
    for (var si = 0; si < sessions.length; si++) {
      var stTurns = sessions[si].turns;
      var streak = 0;
      var streakStart = -1;
      for (var i = 0; i < stTurns.length; i++) {
        var item = stTurns[i];
        if ((item.turn.stage || '') === '오류 수정') {
          if (streak === 0) streakStart = item.globalIndex;
          streak++;
          if (streak > ERROR_STREAK_LIMIT) {
            hits.push({ start: streakStart, end: item.globalIndex, streak: streak });
          }
        } else {
          streak = 0;
          streakStart = -1;
        }
      }
    }
    return hits;
  }

  // ── 세션별 요약 ──────────────────────────────────────────────────────────────

  function sessionSummaries(sessions) {
    return sessions.map(function (sess) {
      var turns = sess.turns.map(function (it) { return it.turn; });
      var totalCalls = turns.reduce(function (s, t) { return s + (t.callCount || 0); }, 0);
      var maxCtx = turns.reduce(function (m, t) { return Math.max(m, t.peakContext || 0); }, 0);
      var totalInput = turns.reduce(function (s, t) {
        return s + (t.tokens ? (t.tokens.input + t.tokens.cacheCreate + t.tokens.cacheRead) : 0);
      }, 0);
      var totalOutput = turns.reduce(function (s, t) { return s + (t.tokens ? t.tokens.output : 0); }, 0);
      return {
        sessionId: sess.sessionId,
        turnCount: turns.length,
        callCount: totalCalls,
        maxContext: maxCtx,
        totalProcessed: totalInput + totalOutput,
      };
    });
  }

  // ── 헬퍼: P4 범위 표시 문자열 ────────────────────────────────────────────────

  function rangeStr(h) {
    if (h.off === '' && h.lim === '') return '전체';
    if (h.off !== '' && h.lim !== '') return 'offset=' + h.off + '/limit=' + h.lim;
    if (h.off !== '') return 'offset=' + h.off;
    return 'limit=' + h.lim;
  }

  // ── 메인 진단 함수 ───────────────────────────────────────────────────────────

  function diagnose(turns) {
    var sessions = groupBySession(turns);
    var patterns = [];

    // P1
    var p1hits = detectP1(sessions);
    if (p1hits.length > 0) {
      patterns.push({
        id: 'P1',
        title: '컨텍스트 누적',
        turnIndexes: p1hits.map(function (h) { return h.globalIndex; }),
        evidence: p1hits.map(function (h) {
          if (h.isCompact) {
            if (h.preTokens !== null) {
              return '턴 #' + (h.globalIndex + 1) + ': 자동 압축 (압축 전 ' + h.preTokens.toLocaleString() + ' → 압축 후 ' + h.postTokens.toLocaleString() + ' 토큰)';
            }
            return '턴 #' + (h.globalIndex + 1) + ': 자동 압축 발생(토큰 수치 없음)';
          }
          return '턴 #' + (h.globalIndex + 1) + ': 기준 ' + h.baseline.toLocaleString() + ' → ' + h.ctx.toLocaleString() + ' (' + Math.round(h.ctx / h.baseline) + '배)';
        }).join('; '),
        suggestion: '작업 단위가 끝날 때마다 /clear로 새로 시작하면 압축 전에 끊을 수 있습니다.',
      });
    }

    // P2
    var p2hits = detectP2(sessions);
    if (p2hits.length > 0) {
      patterns.push({
        id: 'P2',
        title: '짧은 요청에 큰 비용',
        turnIndexes: p2hits.map(function (h) { return h.globalIndex; }),
        evidence: p2hits.map(function (h) {
          return '턴 #' + (h.globalIndex + 1) + ': 프롬프트 ' + h.promptLen + '자, 컨텍스트 ' + h.ctx.toLocaleString() + ' (임계 ' + h.threshold.toLocaleString() + ')';
        }).join('; '),
        suggestion: '이전 대화가 쌓인 상태입니다. 세션을 분리하거나 /clear 후 진행하세요.',
      });
    }

    // P3
    var p3hits = detectP3(sessions);
    if (p3hits.length > 0) {
      patterns.push({
        id: 'P3',
        title: '한 세션에 여러 주제',
        turnIndexes: p3hits.reduce(function (acc, h) { return acc.concat(h.switchIndexes); }, []),
        evidence: p3hits.map(function (h) {
          return '세션 ' + h.sessionId.slice(0, 8) + '…: 단계 전환 ' + h.switches + '회';
        }).join('; '),
        suggestion: '주제별로 세션을 나누고 claude -c로 이어가세요.',
      });
    }

    // P4
    var p4hits = detectP4(sessions);
    if (p4hits.length > 0) {
      patterns.push({
        id: 'P4',
        title: '같은 파일 반복 읽기',
        turnIndexes: p4hits.reduce(function (acc, h) { return acc.concat(h.turnIndexes); }, []),
        evidence: p4hits.map(function (h) {
          var base = h.file.split(/[/\\]/).pop();
          return '"' + base + '" [' + rangeStr(h) + '] ' + h.count + '회';
        }).join('; '),
        suggestion: 'CLAUDE.md에 구조를 적어 두거나, 필요한 부분만 지정해서 읽으세요.',
      });
    }

    // P5
    var p5hits = detectP5(sessions);
    if (p5hits.length > 0) {
      var allIndexes = [];
      p5hits.forEach(function (h) {
        for (var i = h.start; i <= h.end; i++) allIndexes.push(i);
      });
      patterns.push({
        id: 'P5',
        title: '오류 수정 반복',
        turnIndexes: allIndexes,
        evidence: p5hits.map(function (h) {
          return '턴 #' + (h.start + 1) + '~#' + (h.end + 1) + ' (' + h.streak + '회 연속)';
        }).join('; '),
        suggestion: '오류 메시지와 재현 방법을 프롬프트에 함께 붙여서 한 번에 해결하세요.',
      });
    }

    return {
      patterns: patterns,
      sessionSummaries: sessionSummaries(sessions),
    };
  }

  window.Diagnostics = { diagnose: diagnose };
})();

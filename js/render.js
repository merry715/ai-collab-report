(function () {
  'use strict';

  var STAGE_NAMES = ['계획', '구현', '검증', '오류 수정', '기타'];
  var STAGE_COLOR = {
    '계획':    '#3b82f6',
    '구현':    '#16a34a',
    '검증':    '#7c3aed',
    '오류 수정': '#dc2626',
    '기타':    '#6b7280',
  };

  // ── 포맷 헬퍼 ──────────────────────────────────────────────────────────────

  function isoDate(d) {
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  function formatDuration(start, end) {
    if (!start) return { main: '알 수 없음', sub: null };
    var sd = new Date(start);
    var ed = end ? new Date(end) : sd;
    var sStr = isoDate(sd);
    var eStr = isoDate(ed);
    return {
      main: sStr === eStr ? sStr : sStr + ' ~ ' + eStr,
      sub: null,
    };
  }

  function formatTime(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    return isoDate(d) + ' ' +
      String(d.getHours()).padStart(2, '0') + ':' +
      String(d.getMinutes()).padStart(2, '0');
  }

  function formatTokens(n) {
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000)    return Math.round(n / 1000) + 'K';
    return String(n);
  }

  // ── 단계 비율 SVG ──────────────────────────────────────────────────────────

  function buildStageSvg(turns) {
    var counts = {};
    STAGE_NAMES.forEach(function (s) { counts[s] = 0; });
    turns.forEach(function (t) {
      var s = t.stage || '기타';
      counts[s] = (counts[s] || 0) + 1;
    });
    var total = turns.length || 1;

    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '32');
    svg.style.display = 'block';

    var x = 0;
    STAGE_NAMES.forEach(function (s) {
      var pct = (counts[s] / total) * 100;
      if (pct <= 0) return;

      var rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', x + '%');
      rect.setAttribute('y', '0');
      rect.setAttribute('width', pct + '%');
      rect.setAttribute('height', '32');
      rect.setAttribute('fill', STAGE_COLOR[s]);
      svg.appendChild(rect);

      if (pct > 15) {
        var txt = document.createElementNS(ns, 'text');
        txt.setAttribute('x', (x + pct / 2) + '%');
        txt.setAttribute('y', '20');
        txt.setAttribute('text-anchor', 'middle');
        txt.setAttribute('fill', '#fff');
        txt.setAttribute('font-size', '11');
        txt.setAttribute('font-family', '-apple-system, sans-serif');
        txt.setAttribute('font-weight', '600');
        txt.textContent = s + ' ' + Math.round(pct) + '%';
        svg.appendChild(txt);
      }

      x += pct;
    });

    return svg;
  }

  // ── 요약 탭 렌더링 ─────────────────────────────────────────────────────────

  function renderSummary(turns, stats) {
    var el = document.getElementById('tab-summary');
    el.innerHTML = '';

    // Stat cards
    var grid = document.createElement('div');
    grid.className = 'stat-grid';

    var dur = formatDuration(stats.startTime, stats.endTime);
    var cache = (stats.tokens.cacheCreate || 0) + (stats.tokens.cacheRead || 0);
    var cards = [
      { label: '기간',      main: dur.main,                     sub: dur.sub },
      { label: '세션',      main: stats.sessionCount + '개',    sub: null },
      { label: '프롬프트',  main: stats.promptCount + '개',     sub: null },
      { label: '수정 파일', main: stats.fileCount + '개',       sub: null },
      { label: '커밋',      main: stats.commitCount + '개',     sub: null },
      {
        label: '총 토큰',
        main: formatTokens(stats.totalTokens),
        sub: '입력 ' + formatTokens(stats.tokens.input) +
             ' / 출력 ' + formatTokens(stats.tokens.output) +
             ' / 캐시 ' + formatTokens(cache),
      },
    ];

    cards.forEach(function (c) {
      var card = document.createElement('div');
      card.className = 'stat-card';

      var lbl = document.createElement('div');
      lbl.className = 'stat-label';
      lbl.textContent = c.label;

      var val = document.createElement('div');
      val.className = 'stat-value';
      val.textContent = c.main;

      card.appendChild(lbl);
      card.appendChild(val);

      if (c.sub) {
        var sub = document.createElement('div');
        sub.className = 'stat-sub';
        sub.textContent = c.sub;
        card.appendChild(sub);
      }

      grid.appendChild(card);
    });

    el.appendChild(grid);

    // Stage bar section
    var section = document.createElement('div');
    section.className = 'stage-bar-section';
    section.id = 'stage-bar-section';

    var title = document.createElement('h2');
    title.textContent = '단계별 비율';
    section.appendChild(title);

    var wrap = document.createElement('div');
    wrap.className = 'stage-bar-wrap';
    wrap.style.borderRadius = '4px';
    wrap.style.overflow = 'hidden';
    wrap.appendChild(buildStageSvg(turns));
    section.appendChild(wrap);

    // Legend
    var legend = document.createElement('div');
    legend.className = 'stage-legend';

    var counts = {};
    STAGE_NAMES.forEach(function (s) { counts[s] = 0; });
    turns.forEach(function (t) { counts[t.stage || '기타']++; });
    var total = turns.length || 1;

    STAGE_NAMES.forEach(function (s) {
      var item = document.createElement('div');
      item.className = 'legend-item';

      var dot = document.createElement('div');
      dot.className = 'legend-dot';
      dot.style.background = STAGE_COLOR[s];

      var pct = Math.round(counts[s] / total * 100);
      var lbl = document.createElement('span');
      lbl.textContent = s + ' (' + counts[s] + '개 / ' + pct + '%)';

      item.appendChild(dot);
      item.appendChild(lbl);
      legend.appendChild(item);
    });

    section.appendChild(legend);
    el.appendChild(section);
  }

  // ── 타임라인 탭 렌더링 ────────────────────────────────────────────────────

  function renderTimeline(turns, onStageChange) {
    var el = document.getElementById('tab-timeline');
    el.innerHTML = '';

    // Filter buttons
    var filters = document.createElement('div');
    filters.className = 'timeline-filters';

    function makeFilterBtn(label, value) {
      var btn = document.createElement('button');
      btn.className = 'filter-btn' + (value === null ? ' active-filter' : '');
      btn.dataset.filter = value === null ? '__all__' : value;
      btn.textContent = label;
      if (value !== null) btn.dataset.stageFilter = value;
      btn.addEventListener('click', function () {
        document.querySelectorAll('.filter-btn').forEach(function (b) {
          b.classList.remove('active-filter');
        });
        btn.classList.add('active-filter');
        applyFilter(value);
      });
      return btn;
    }

    filters.appendChild(makeFilterBtn('전체', null));
    STAGE_NAMES.forEach(function (s) {
      filters.appendChild(makeFilterBtn(s, s));
    });

    el.appendChild(filters);

    // Turn cards
    var list = document.createElement('div');
    list.className = 'timeline-list';

    turns.forEach(function (turn, idx) {
      list.appendChild(buildTurnCard(turn, idx, onStageChange));
    });

    el.appendChild(list);
  }

  function applyFilter(stage) {
    document.querySelectorAll('.turn-card').forEach(function (card) {
      var show = stage === null || card.dataset.stage === stage;
      card.style.display = show ? '' : 'none';
    });
  }

  // ── 턴 카드 ───────────────────────────────────────────────────────────────

  function buildTurnCard(turn, idx, onStageChange) {
    var card = document.createElement('div');
    card.className = 'turn-card';
    card.dataset.stage = turn.stage || '기타';

    // ─ Header ─
    var header = document.createElement('div');
    header.className = 'card-header';

    var num = document.createElement('span');
    num.className = 'turn-num';
    num.textContent = '#' + (idx + 1);

    var time = document.createElement('span');
    time.className = 'turn-time';
    time.textContent = formatTime(turn.timestamp);

    // Stage select (F-07)
    var select = document.createElement('select');
    select.className = 'stage-select';
    select.dataset.stage = turn.stage || '기타';
    STAGE_NAMES.forEach(function (s) {
      var opt = document.createElement('option');
      opt.value = s;
      opt.textContent = s;
      if (s === (turn.stage || '기타')) opt.selected = true;
      select.appendChild(opt);
    });

    select.addEventListener('click', function (e) { e.stopPropagation(); });
    select.addEventListener('change', function (e) {
      e.stopPropagation();
      var newStage = e.target.value;
      select.dataset.stage = newStage;
      card.dataset.stage = newStage;
      modBadge.hidden = false;
      onStageChange(idx, newStage);
    });

    // Badges
    var modBadge = document.createElement('span');
    modBadge.className = 'badge badge-modified';
    modBadge.textContent = '직접 수정';
    modBadge.hidden = true;

    var decBadge = document.createElement('span');
    decBadge.className = 'badge badge-decision';
    decBadge.textContent = '의사결정';
    decBadge.hidden = !turn.isDecision;

    var intBadge = document.createElement('span');
    intBadge.className = 'badge badge-interrupted';
    intBadge.textContent = '중단됨';
    intBadge.hidden = !turn.interrupted;

    // Prompt preview
    var preview = document.createElement('span');
    preview.className = 'prompt-preview';
    var previewText = (turn.promptText || '').replace(/\n/g, ' ');
    preview.textContent = previewText.length > 110 ? previewText.slice(0, 110) + '…' : previewText;

    var icon = document.createElement('span');
    icon.className = 'expand-icon';

    header.appendChild(num);
    header.appendChild(time);
    header.appendChild(select);
    header.appendChild(modBadge);
    header.appendChild(decBadge);
    header.appendChild(intBadge);
    header.appendChild(preview);
    header.appendChild(icon);

    // ─ Body ─
    var body = document.createElement('div');
    body.className = 'card-body';

    // Prompt full
    appendSection(body, '프롬프트', function (wrap) {
      var txt = document.createElement('div');
      txt.className = 'body-text prompt-full';
      txt.textContent = turn.promptText || '';
      wrap.appendChild(txt);
    });

    // Response summary
    var responseText = (turn.responseTexts || []).join('\n');
    if (responseText) {
      appendSection(body, '응답 요약', function (wrap) {
        var txt = document.createElement('div');
        txt.className = 'body-text response-text';
        txt.textContent = responseText.length > 300 ? responseText.slice(0, 300) + '…' : responseText;
        wrap.appendChild(txt);
      });
    }

    // Tools
    if (turn.tools && turn.tools.length) {
      appendSection(body, '사용 도구', function (wrap) {
        var chips = document.createElement('div');
        chips.className = 'chip-list';
        turn.tools.forEach(function (t) {
          var c = document.createElement('span');
          c.className = 'chip chip-tool';
          c.textContent = t.name;
          chips.appendChild(c);
        });
        // Failed tools
        var errorCount = (turn.toolResults || []).filter(function (r) { return r.isError; }).length;
        if (errorCount > 0) {
          var ec = document.createElement('span');
          ec.className = 'chip chip-error';
          ec.textContent = '실패 ' + errorCount + '개';
          chips.appendChild(ec);
        }
        wrap.appendChild(chips);
      });
    }

    // Edited files
    if (turn.editedFiles && turn.editedFiles.length) {
      appendSection(body, '수정 파일', function (wrap) {
        var chips = document.createElement('div');
        chips.className = 'chip-list';
        turn.editedFiles.forEach(function (f) {
          var c = document.createElement('span');
          c.className = 'chip chip-file';
          c.textContent = f;
          chips.appendChild(c);
        });
        wrap.appendChild(chips);
      });
    }

    // Commits
    if (turn.commits && turn.commits.length) {
      appendSection(body, '커밋', function (wrap) {
        var chips = document.createElement('div');
        chips.className = 'chip-list';
        turn.commits.forEach(function (cm) {
          var c = document.createElement('span');
          c.className = 'chip chip-commit';
          c.textContent = cm.hash.slice(0, 7) + ' ' + cm.message;
          chips.appendChild(c);
        });
        wrap.appendChild(chips);
      });
    }

    // Stage reason
    if (turn.stageReason) {
      appendSection(body, '분류 근거', function (wrap) {
        var txt = document.createElement('div');
        txt.className = 'stage-reason';
        txt.textContent = turn.stageReason;
        wrap.appendChild(txt);
      });
    }

    // Decision highlight
    if (turn.isDecision) {
      appendSection(body, '의사결정', function (wrap) {
        var div = document.createElement('div');
        div.className = 'decision-highlight';
        div.textContent = '방향 전환 지점: ' + (turn.decisionReason || '');
        wrap.appendChild(div);
      });
    }

    card.appendChild(header);
    card.appendChild(body);

    // Toggle expand
    header.addEventListener('click', function () {
      card.classList.toggle('expanded');
    });

    return card;
  }

  function appendSection(parent, label, buildFn) {
    var sec = document.createElement('div');
    sec.className = 'body-section';

    var lbl = document.createElement('div');
    lbl.className = 'body-label';
    lbl.textContent = label;
    sec.appendChild(lbl);

    buildFn(sec);
    parent.appendChild(sec);
  }

  // ── 토큰 진단 탭 렌더링 ──────────────────────────────────────────────────

  function renderDiagnostics(turns, diagResult) {
    var el = document.getElementById('tab-diagnostics');
    el.innerHTML = '';

    var patterns = diagResult.patterns;
    var summaries = diagResult.sessionSummaries;

    // 감지된 턴 인덱스 집합 (막대 색상 구분용)
    var flaggedSet = {};
    patterns.forEach(function (p) {
      p.turnIndexes.forEach(function (i) { flaggedSet[i] = true; });
    });

    // ── 막대 그래프 ────────────────────────────────────────────────────────
    var graphSection = document.createElement('div');
    graphSection.className = 'diag-section';
    var graphTitle = document.createElement('h2');
    graphTitle.textContent = '턴별 컨텍스트 크기';
    graphSection.appendChild(graphTitle);
    graphSection.appendChild(buildContextBarChart(turns, flaggedSet));
    el.appendChild(graphSection);

    // ── 패턴 카드 ──────────────────────────────────────────────────────────
    var patternSection = document.createElement('div');
    patternSection.className = 'diag-section';
    var patTitle = document.createElement('h2');
    patTitle.textContent = '감지된 낭비 패턴';
    patternSection.appendChild(patTitle);

    if (patterns.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'diag-empty';
      empty.textContent = '감지된 낭비 패턴이 없습니다.';
      patternSection.appendChild(empty);
    } else {
      patterns.forEach(function (p) {
        patternSection.appendChild(buildPatternCard(p));
      });
    }
    el.appendChild(patternSection);

    // ── 세션별 요약 표 ─────────────────────────────────────────────────────
    var tableSection = document.createElement('div');
    tableSection.className = 'diag-section';
    var tblTitle = document.createElement('h2');
    tblTitle.textContent = '세션별 요약';
    tableSection.appendChild(tblTitle);
    tableSection.appendChild(buildSessionTable(summaries));
    el.appendChild(tableSection);
  }

  function buildContextBarChart(turns, flaggedSet) {
    var ns = 'http://www.w3.org/2000/svg';
    var n = turns.length;
    if (n === 0) {
      var empty = document.createElement('div');
      empty.className = 'diag-empty';
      empty.textContent = '데이터가 없습니다.';
      return empty;
    }

    // Layout constants
    var AXIS_W  = 48;  // y축 레이블 영역
    var GAP_W   = 3;   // 막대 간격
    var PAD_R   = 8;
    var PAD_TOP = 14;  // 맨 위 눈금 글자 클리핑 방지
    var BAR_H   = 110; // 막대 높이 영역
    var XLAB_H  = 18;  // x축 레이블 높이
    var HEIGHT  = PAD_TOP + BAR_H + XLAB_H;

    // 막대 폭: 카드 실제 폭 기반으로 계산, 최대 40px
    var availW = Math.max(300, (document.body ? document.body.clientWidth : 600) - 80) - AXIS_W - PAD_R;
    var BAR_W = Math.min(40, Math.max(4, Math.floor((availW - Math.max(0, n - 1) * GAP_W) / n)));
    var W = AXIS_W + n * BAR_W + Math.max(0, n - 1) * GAP_W + PAD_R;

    var maxCtx = 0;
    turns.forEach(function (t) { if ((t.peakContext || 0) > maxCtx) maxCtx = t.peakContext; });
    if (maxCtx === 0) maxCtx = 1;

    // Auto nice ticks: 4~5개 눈금 (0 포함)
    var NICE_STEPS = [1000, 2000, 5000, 10000, 20000, 50000, 100000, 150000, 200000, 500000];
    var tickStep = NICE_STEPS[NICE_STEPS.length - 1];
    for (var nsi = 0; nsi < NICE_STEPS.length; nsi++) {
      if (Math.ceil(maxCtx / NICE_STEPS[nsi]) <= 5) { tickStep = NICE_STEPS[nsi]; break; }
    }
    var numTicks = Math.ceil(maxCtx / tickStep);
    var tickMax = numTicks * tickStep;

    var wrap = document.createElement('div');
    wrap.className = 'diag-chart-wrap';

    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + HEIGHT);
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', HEIGHT);
    svg.setAttribute('preserveAspectRatio', 'xMinYMid meet');
    svg.style.display = 'block';
    svg.style.minWidth = Math.min(W, 320) + 'px';

    function barX(i) { return AXIS_W + i * (BAR_W + GAP_W); }
    function tickY(val) { return PAD_TOP + Math.round(BAR_H - (val / tickMax) * BAR_H); }

    // ─ Y축 눈금선 & 레이블 ─
    for (var ti = 0; ti <= numTicks; ti++) {
      var tickVal = ti * tickStep;
      var ty = tickY(tickVal);

      // 눈금선 (전체 폭)
      var gridLine = document.createElementNS(ns, 'line');
      gridLine.setAttribute('x1', AXIS_W);
      gridLine.setAttribute('y1', ty);
      gridLine.setAttribute('x2', W - PAD_R);
      gridLine.setAttribute('y2', ty);
      gridLine.setAttribute('stroke', ti === 0 ? '#94a3b8' : '#e2e8f0');
      gridLine.setAttribute('stroke-width', ti === 0 ? '1' : '0.5');
      svg.appendChild(gridLine);

      // Y 레이블
      if (ti > 0) {
        var yLbl = document.createElementNS(ns, 'text');
        yLbl.setAttribute('x', AXIS_W - 4);
        yLbl.setAttribute('y', ty + 4);
        yLbl.setAttribute('text-anchor', 'end');
        yLbl.setAttribute('fill', '#94a3b8');
        yLbl.setAttribute('font-size', '9');
        yLbl.setAttribute('font-family', '-apple-system, sans-serif');
        yLbl.textContent = tickVal >= 1000 ? (tickVal / 1000) + 'K' : String(tickVal);
        svg.appendChild(yLbl);
      }
    }

    // ─ 세션 구분선 ─
    var prevSid = null;
    turns.forEach(function (t, i) {
      if (prevSid !== null && t.sessionId !== prevSid) {
        var x = barX(i) - GAP_W / 2;
        var divLine = document.createElementNS(ns, 'line');
        divLine.setAttribute('x1', x);
        divLine.setAttribute('y1', PAD_TOP);
        divLine.setAttribute('x2', x);
        divLine.setAttribute('y2', PAD_TOP + BAR_H);
        divLine.setAttribute('stroke', '#94a3b8');
        divLine.setAttribute('stroke-width', '1');
        divLine.setAttribute('stroke-dasharray', '4,3');
        svg.appendChild(divLine);
      }
      prevSid = t.sessionId;
    });

    // ─ 막대 ─
    turns.forEach(function (t, i) {
      var ctx = t.peakContext || 0;
      var h = Math.max(ctx > 0 ? 2 : 0, Math.round((ctx / tickMax) * BAR_H));
      var x = barX(i);
      var y = PAD_TOP + BAR_H - h;
      var flagged = flaggedSet[i];
      // compacted=true(압축 직후) 주황, 패턴 감지 빨강, 일반 파랑
      var color = t.compacted ? '#f59e0b' : (flagged ? '#dc2626' : '#3b82f6');

      var rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', x);
      rect.setAttribute('y', y);
      rect.setAttribute('width', BAR_W);
      rect.setAttribute('height', h);
      rect.setAttribute('fill', color);
      rect.setAttribute('rx', '1');

      var promptPreview = (t.promptText || '').slice(0, 60).replace(/\n/g, ' ');
      var outputTok = t.tokens ? t.tokens.output : 0;
      var compactNote = t.compacted ? '\n[자동 압축 직후]' : '';
      rect.setAttribute('title',
        '턴 #' + (i + 1) + compactNote + '\n' +
        '프롬프트: ' + promptPreview + '\n' +
        '컨텍스트: ' + ctx.toLocaleString() + '\n' +
        '출력: ' + outputTok.toLocaleString()
      );
      svg.appendChild(rect);
    });

    // ─ X축 턴 번호 ─
    // 한 번에 모두 표시하면 겹치므로, 일정 간격으로만 표시
    var xLabelStep = n <= 20 ? 1 : n <= 40 ? 2 : 5;
    turns.forEach(function (t, i) {
      if ((i + 1) % xLabelStep !== 0 && i !== 0 && i !== n - 1) return;
      var xLbl = document.createElementNS(ns, 'text');
      xLbl.setAttribute('x', barX(i) + BAR_W / 2);
      xLbl.setAttribute('y', PAD_TOP + BAR_H + XLAB_H - 3);
      xLbl.setAttribute('text-anchor', 'middle');
      xLbl.setAttribute('fill', '#94a3b8');
      xLbl.setAttribute('font-size', '8');
      xLbl.setAttribute('font-family', '-apple-system, sans-serif');
      xLbl.textContent = String(i + 1);
      svg.appendChild(xLbl);
    });

    wrap.appendChild(svg);

    // 범례
    var legend = document.createElement('div');
    legend.className = 'diag-chart-legend';
    [
      { color: '#3b82f6', label: '일반' },
      { color: '#dc2626', label: '낭비 패턴 감지' },
      { color: '#f59e0b', label: '자동 압축 직후' },
    ].forEach(function (item) {
      var div = document.createElement('div');
      div.className = 'legend-item';
      var dot = document.createElement('div');
      dot.className = 'legend-dot';
      dot.style.background = item.color;
      var lbl = document.createElement('span');
      lbl.textContent = item.label;
      div.appendChild(dot);
      div.appendChild(lbl);
      legend.appendChild(div);
    });
    wrap.appendChild(legend);

    return wrap;
  }

  function buildPatternCard(p) {
    var card = document.createElement('div');
    card.className = 'pattern-card';

    var header = document.createElement('div');
    header.className = 'pattern-header';

    var badge = document.createElement('span');
    badge.className = 'pattern-id';
    badge.textContent = p.id;

    var title = document.createElement('span');
    title.className = 'pattern-title';
    title.textContent = p.title;

    header.appendChild(badge);
    header.appendChild(title);
    card.appendChild(header);

    var evidence = document.createElement('div');
    evidence.className = 'pattern-evidence';
    evidence.textContent = p.evidence;
    card.appendChild(evidence);

    // Turn links
    if (p.turnIndexes && p.turnIndexes.length) {
      var linkWrap = document.createElement('div');
      linkWrap.className = 'pattern-turns';
      var unique = p.turnIndexes.filter(function (v, i, a) { return a.indexOf(v) === i; }).sort(function (a, b) { return a - b; });
      unique.forEach(function (idx) {
        var btn = document.createElement('button');
        btn.className = 'pattern-turn-link';
        btn.textContent = '#' + (idx + 1);
        btn.addEventListener('click', function () {
          // Switch to timeline tab and scroll to that card
          document.querySelectorAll('.tab-btn').forEach(function (b) {
            b.classList.toggle('active', b.dataset.tab === 'timeline');
          });
          document.querySelectorAll('.tab-panel').forEach(function (panel) {
            panel.classList.toggle('active', panel.id === 'tab-timeline');
          });
          var cards = document.querySelectorAll('.turn-card');
          if (cards[idx]) {
            cards[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
            cards[idx].classList.add('highlighted');
            setTimeout(function () { cards[idx].classList.remove('highlighted'); }, 1500);
          }
        });
        linkWrap.appendChild(btn);
      });
      card.appendChild(linkWrap);
    }

    var suggestion = document.createElement('div');
    suggestion.className = 'pattern-suggestion';
    suggestion.textContent = '개선 제안: ' + p.suggestion;
    card.appendChild(suggestion);

    return card;
  }

  function buildSessionTable(summaries) {
    var wrap = document.createElement('div');
    wrap.className = 'diag-table-wrap';

    var table = document.createElement('table');
    table.className = 'diag-table';

    var thead = document.createElement('thead');
    thead.innerHTML = '<tr><th>세션 ID</th><th>턴</th><th>API 호출</th><th>최대 컨텍스트</th><th>총 처리 토큰</th></tr>';
    table.appendChild(thead);

    var tbody = document.createElement('tbody');
    summaries.forEach(function (s) {
      var tr = document.createElement('tr');
      tr.innerHTML =
        '<td><code>' + (s.sessionId || '-').slice(0, 8) + '…</code></td>' +
        '<td>' + s.turnCount + '</td>' +
        '<td>' + s.callCount + '</td>' +
        '<td>' + (s.maxContext || 0).toLocaleString() + '</td>' +
        '<td>' + (s.totalProcessed || 0).toLocaleString() + '</td>';
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  // ── 요약 탭 패턴 카드 추가 ────────────────────────────────────────────────

  function renderPatternBadge(patternCount) {
    var existing = document.getElementById('summary-pattern-card');
    if (existing) existing.remove();
    if (patternCount === 0) return;

    var grid = document.querySelector('.stat-grid');
    if (!grid) return;

    var card = document.createElement('div');
    card.id = 'summary-pattern-card';
    card.className = 'stat-card stat-card-warning';
    card.style.cursor = 'pointer';
    card.title = '토큰 진단 탭으로 이동';

    var lbl = document.createElement('div');
    lbl.className = 'stat-label';
    lbl.textContent = '낭비 패턴';

    var val = document.createElement('div');
    val.className = 'stat-value';
    val.style.color = '#dc2626';
    val.textContent = patternCount + '개';

    var sub = document.createElement('div');
    sub.className = 'stat-sub';
    sub.textContent = '토큰 진단 탭 확인';

    card.appendChild(lbl);
    card.appendChild(val);
    card.appendChild(sub);
    card.addEventListener('click', function () {
      document.querySelectorAll('.tab-btn').forEach(function (b) {
        b.classList.toggle('active', b.dataset.tab === 'diagnostics');
      });
      document.querySelectorAll('.tab-panel').forEach(function (p) {
        p.classList.toggle('active', p.id === 'tab-diagnostics');
      });
    });
    grid.appendChild(card);
  }

  // ── 공개 API ───────────────────────────────────────────────────────────────

  window.Render = {
    renderSummary: renderSummary,
    renderTimeline: renderTimeline,
    renderDiagnostics: renderDiagnostics,
    renderPatternBadge: renderPatternBadge,
  };
})();

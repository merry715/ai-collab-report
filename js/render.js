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

  function formatDuration(start, end) {
    if (!start) return { main: '알 수 없음', sub: null };
    var sd = new Date(start);
    var ed = end ? new Date(end) : sd;
    var fmt = function (d) { return (d.getMonth() + 1) + '/' + d.getDate(); };
    var sStr = fmt(sd);
    var eStr = fmt(ed);
    return {
      main: sStr === eStr ? sStr : sStr + ' ~ ' + eStr,
      sub: String(sd.getFullYear()),
    };
  }

  function formatTime(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    var mo = d.getMonth() + 1;
    var da = d.getDate();
    var hh = String(d.getHours()).padStart(2, '0');
    var mm = String(d.getMinutes()).padStart(2, '0');
    return mo + '/' + da + ' ' + hh + ':' + mm;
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

  // ── 공개 API ───────────────────────────────────────────────────────────────

  window.Render = { renderSummary: renderSummary, renderTimeline: renderTimeline };
})();

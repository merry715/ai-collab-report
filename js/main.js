(function () {
  'use strict';

  var classifiedTurns = [];

  // ── 데이터 로드 ────────────────────────────────────────────────────────────

  function loadData(jsonlTexts) {
    var allTurns = [];
    var totalSkipped = 0;

    jsonlTexts.forEach(function (text) {
      var result = Parser.parseJsonl(text);
      totalSkipped += result.skippedLines;
      allTurns = allTurns.concat(Parser.buildTurns(result.entries));
    });

    // 시간순 정렬
    allTurns.sort(function (a, b) {
      return (a.timestamp || '').localeCompare(b.timestamp || '');
    });

    classifiedTurns = Classifier.classifyTurns(allTurns);

    // 건너뛴 줄 안내
    var notice = document.getElementById('skipped-notice');
    if (totalSkipped > 0) {
      notice.hidden = false;
      notice.textContent = '건너뛴 줄: ' + totalSkipped + '개';
    } else {
      notice.hidden = true;
    }

    // 화면 전환
    document.getElementById('start-screen').hidden = true;
    document.getElementById('app').hidden = false;

    renderAll();
    switchTab('summary');
  }

  function renderAll() {
    var summary = Parser.summarize(classifiedTurns);
    var allFiles = new Set();
    classifiedTurns.forEach(function (t) {
      (t.editedFiles || []).forEach(function (f) { allFiles.add(f); });
    });
    var allCommits = Exporter.dedupeCommits(classifiedTurns);

    var totalTokens = summary.tokens.input + summary.tokens.output +
                      summary.tokens.cacheCreate + summary.tokens.cacheRead;

    Render.renderSummary(classifiedTurns, {
      startTime:    summary.startTime,
      endTime:      summary.endTime,
      sessionCount: summary.sessionCount,
      promptCount:  summary.promptCount,
      tokens:       summary.tokens,
      fileCount:    allFiles.size,
      commitCount:  allCommits.length,
      totalTokens:  totalTokens,
    });

    var diagResult = Diagnostics.diagnose(classifiedTurns);
    Render.renderDiagnostics(classifiedTurns, diagResult);
    Render.renderPatternBadge(diagResult.patterns.length);

    initExportTab(classifiedTurns, diagResult);

    Render.renderTimeline(classifiedTurns, function onStageChange(idx, newStage) {
      classifiedTurns[idx].stage = newStage;
      classifiedTurns[idx].stageModified = true;
      // 요약 탭의 비율 막대 갱신
      var s2 = Parser.summarize(classifiedTurns);
      var f2 = new Set();
      classifiedTurns.forEach(function (t) {
        (t.editedFiles || []).forEach(function (f) { f2.add(f); });
      });
      var c2 = Exporter.dedupeCommits(classifiedTurns);
      Render.renderSummary(classifiedTurns, {
        startTime:    s2.startTime,
        endTime:      s2.endTime,
        sessionCount: s2.sessionCount,
        promptCount:  s2.promptCount,
        tokens:       s2.tokens,
        fileCount:    f2.size,
        commitCount:  c2.length,
        totalTokens:  s2.tokens.input + s2.tokens.output + s2.tokens.cacheCreate + s2.tokens.cacheRead,
      });
    });
  }

  // ── 탭 전환 ────────────────────────────────────────────────────────────────

  function switchTab(name) {
    document.querySelectorAll('.tab-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.tab === name);
    });
    document.querySelectorAll('.tab-panel').forEach(function (panel) {
      panel.classList.toggle('active', panel.id === 'tab-' + name);
    });
  }

  document.getElementById('tabs').addEventListener('click', function (e) {
    if (e.target.classList.contains('tab-btn')) {
      switchTab(e.target.dataset.tab);
    }
  });

  // ── 샘플 버튼 ──────────────────────────────────────────────────────────────

  document.getElementById('sample-btn').addEventListener('click', function () {
    var sessions = window.SAMPLE_SESSIONS;
    if (!sessions || !sessions.length) {
      alert('샘플 데이터가 없습니다.');
      return;
    }
    loadData(sessions);
  });

  // ── 파일 드롭 / 선택 ───────────────────────────────────────────────────────

  function readFiles(files) {
    if (!files.length) return;
    var texts = [];
    var done = 0;
    Array.from(files).forEach(function (file) {
      var reader = new FileReader();
      reader.onload = function (e) {
        texts.push(e.target.result);
        if (++done === files.length) loadData(texts);
      };
      reader.readAsText(file, 'utf-8');
    });
  }

  document.getElementById('file-input').addEventListener('change', function (e) {
    readFiles(e.target.files);
    e.target.value = '';
  });

  var dropZone = document.getElementById('drop-zone');
  dropZone.addEventListener('dragover', function (e) {
    e.preventDefault();
    dropZone.classList.add('dragover');
  });
  dropZone.addEventListener('dragleave', function () {
    dropZone.classList.remove('dragover');
  });
  dropZone.addEventListener('drop', function (e) {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    readFiles(e.dataTransfer.files);
  });

  // ── 내보내기 탭 ────────────────────────────────────────────────────────────

  function initExportTab(turns, diagResult) {
    var container = document.getElementById('tab-export');
    container.innerHTML =
      '<div class="export-panel">' +
        '<div class="export-controls">' +
          '<label class="mask-label">' +
            '<input type="checkbox" id="mask-checkbox" checked> 민감 정보 가리기' +
          '</label>' +
          '<button id="export-md-btn" class="btn-primary">Markdown 내려받기</button>' +
          '<button id="export-html-btn" class="btn-secondary">HTML 내려받기</button>' +
        '</div>' +
        '<pre id="export-preview" class="export-preview"></pre>' +
      '</div>';

    function getOptions() {
      return { applyMask: document.getElementById('mask-checkbox').checked };
    }

    function updatePreview() {
      document.getElementById('export-preview').textContent =
        Exporter.toMarkdown(turns, diagResult, getOptions());
    }

    function download(filename, content, mime) {
      var blob = new Blob([content], { type: mime + ';charset=utf-8;' });
      var url  = URL.createObjectURL(blob);
      var a    = document.createElement('a');
      a.href     = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }

    document.getElementById('mask-checkbox').addEventListener('change', updatePreview);
    document.getElementById('export-md-btn').addEventListener('click', function () {
      download('AI_COLLAB_LOG.md',
        Exporter.toMarkdown(turns, diagResult, getOptions()), 'text/markdown');
    });
    document.getElementById('export-html-btn').addEventListener('click', function () {
      download('AI_COLLAB_LOG.html',
        Exporter.toHtml(turns, diagResult, getOptions()), 'text/html');
    });

    updatePreview();
  }

  // ── 처음으로 ───────────────────────────────────────────────────────────────

  document.getElementById('reset-btn').addEventListener('click', function () {
    document.getElementById('app').hidden = true;
    document.getElementById('start-screen').hidden = false;
    document.getElementById('skipped-notice').hidden = true;
    classifiedTurns = [];
  });
})();

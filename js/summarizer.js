(function () {
  'use strict';

  var PRESETS = {
    anthropic: {
      url: 'https://api.anthropic.com/v1/messages',
      authHeader: 'x-api-key',
      authPrefix: '',
      defaultModel: 'claude-haiku-5-5',
      extraHeaders: { 'anthropic-dangerous-direct-browser-access': 'true' },
    },
    factchat: {
      url: 'https://api.baze.co/v1/gateway/claude/v1/messages/',
      authHeader: 'x-api-key',
      authPrefix: '',
      defaultModel: 'claude-haiku-5-5',
      extraHeaders: {},
    },
  };

  var COMMON_HEADERS = {
    'anthropic-version': '2023-06-01',
    'content-type': 'application/json',
  };

  var MIN_CHARS = 300;
  var MAX_TOKENS = 300;
  var CONCURRENCY = 2;
  var MAX_RETRIES = 3;
  var BASE_DELAY = 2000;

  function summarizableTurns(turns) {
    return (turns || []).filter(function (t) {
      return ((t.responseTexts || []).join('\n')).length > MIN_CHARS;
    });
  }

  function estimateInputTokens(turns) {
    return summarizableTurns(turns).reduce(function (sum, t) {
      return sum + Math.round(((t.responseTexts || []).join('\n')).length / 4);
    }, 0);
  }

  function buildHeaders(presetKey, apiKey) {
    var p = PRESETS[presetKey];
    var h = Object.assign({}, COMMON_HEADERS);
    Object.keys(p.extraHeaders || {}).forEach(function (k) { h[k] = p.extraHeaders[k]; });
    h[p.authHeader] = p.authPrefix + apiKey;
    return h;
  }

  function buildBody(model, text, extraNames) {
    var masked = (window.Exporter && window.Exporter.mask)
      ? window.Exporter.mask(text, extraNames || []) : text;
    return JSON.stringify({
      model: model,
      max_tokens: MAX_TOKENS,
      thinking: { type: 'disabled' },
      messages: [{
        role: 'user',
        content: 'AI 협업 세션에서 AI가 다음 응답에서 무엇을 했는지 한국어 1~2문장으로 요약해 줘.\n\n' + masked,
      }],
    });
  }

  function defaultWait(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  async function callApi(presetKey, apiKey, model, text, signal, fetchFn, attempt, waitFn, extraNames) {
    var p = PRESETS[presetKey];
    var resp;
    try {
      resp = await fetchFn(p.url, {
        method: 'POST',
        headers: buildHeaders(presetKey, apiKey),
        body: buildBody(model, text, extraNames),
        signal: signal || undefined,
      });
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      var ne = new Error('브라우저에서 이 서버로 직접 연결할 수 없습니다');
      ne.type = 'network';
      throw ne;
    }

    if (resp.status === 401 || resp.status === 403) {
      var ae = new Error('키가 올바르지 않습니다');
      ae.type = 'auth';
      throw ae;
    }

    if ((resp.status === 429 || resp.status === 529) && attempt < MAX_RETRIES) {
      var ra = parseInt((resp.headers && resp.headers.get('retry-after')) || '0', 10) || 0;
      var ms = ra > 0 ? ra * 1000 : BASE_DELAY * Math.pow(2, attempt);
      await (waitFn || defaultWait)(ms);
      return callApi(presetKey, apiKey, model, text, signal, fetchFn, attempt + 1, waitFn, extraNames);
    }

    if (!resp.ok) {
      throw new Error('API 오류: ' + resp.status);
    }

    var json = await resp.json();
    var textBlock = (json.content || []).find(function (b) { return b.type === 'text'; });
    var result = textBlock ? textBlock.text.trim() : '';
    if (json.stop_reason === 'max_tokens' && result) result += '…';
    return result;
  }

  async function summarizeAll(turns, opts, fetchFn, waitFn) {
    if (typeof fetchFn !== 'function') {
      fetchFn = typeof fetch !== 'undefined' ? fetch : function () {
        return Promise.reject(new Error('fetch is not available'));
      };
    }

    var eligible = (turns || []).reduce(function (arr, t, i) {
      if (((t.responseTexts || []).join('\n')).length > MIN_CHARS) {
        arr.push({ turn: t, idx: i });
      }
      return arr;
    }, []);

    var extraNames = (window.Exporter && window.Exporter.extractAllUsernames)
      ? window.Exporter.extractAllUsernames(turns || []) : [];

    var total = eligible.length;
    var completed = 0;
    var successCount = 0;
    var failedCount = 0;
    var qIdx = 0;
    var aborted = false;
    var doneResult = null;

    async function worker() {
      while (qIdx < eligible.length && !aborted) {
        var item = eligible[qIdx++];
        var text = (item.turn.responseTexts || []).join('\n');
        try {
          var summary = await callApi(
            opts.preset, opts.apiKey, opts.model, text,
            opts.signal, fetchFn, 0, waitFn, extraNames
          );
          if (!summary) {
            failedCount++;
          } else {
            item.turn.aiSummary = summary;
            item.turn.aiSummaryModel = opts.model;
            successCount++;
            if (opts.onTurnDone) opts.onTurnDone(item.idx, item.turn);
          }
          completed++;
          if (opts.onProgress) opts.onProgress(completed, total);
        } catch (err) {
          if (err && err.name === 'AbortError') { aborted = true; return; }
          if (err && (err.type === 'auth' || err.type === 'network')) {
            aborted = true;
            doneResult = { error: err.message, type: err.type };
            return;
          }
          failedCount++;
          completed++;
          if (opts.onProgress) opts.onProgress(completed, total);
        }
      }
    }

    var n = Math.min(CONCURRENCY, Math.max(eligible.length, 1));
    var workers = [];
    for (var i = 0; i < n; i++) workers.push(worker());
    await Promise.all(workers);

    if (opts.onDone) opts.onDone(doneResult || { error: null, done: successCount, failed: failedCount });
  }

  window.Summarizer = {
    PRESETS: PRESETS,
    summarizableTurns: summarizableTurns,
    estimateInputTokens: estimateInputTokens,
    summarizeAll: summarizeAll,
  };
})();

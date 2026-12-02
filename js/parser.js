(function () {
  'use strict';

  // System-injected user message patterns that are NOT real user prompts
  const META_TAG_RE = /^<(local-command-caveat|command-name|command-message|local-command-stdout|local-command-stderr|system-reminder)/;

  function isRealPrompt(entry) {
    if (entry.isSidechain || entry.isMeta) return false;
    if (entry.type !== 'user' || !entry.message || entry.message.role !== 'user') return false;

    const content = entry.message.content;
    if (typeof content === 'string') {
      return !META_TAG_RE.test(content.trimStart());
    }
    if (Array.isArray(content)) {
      // tool_result arrays are not prompts
      if (content.some(b => b.type === 'tool_result')) return false;
      // arrays with at least one text block are real prompts (may also have image blocks)
      return content.some(b => b.type === 'text');
    }
    return false;
  }

  function extractPrompt(message) {
    const content = message.content;
    if (typeof content === 'string') return { promptText: content, hasImage: false };
    const text = content.filter(b => b.type === 'text').map(b => b.text || '').join('\n');
    const hasImage = content.some(b => b.type === 'image');
    return { promptText: text, hasImage };
  }

  /**
   * Parse JSONL text. Broken lines are silently skipped.
   * @returns {{ entries: object[], skippedLines: number }}
   */
  function parseJsonl(text) {
    const lines = text.split('\n');
    const entries = [];
    let skippedLines = 0;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        entries.push(JSON.parse(trimmed));
      } catch {
        skippedLines++;
      }
    }
    return { entries, skippedLines };
  }

  /**
   * Group entries into turns. One turn = one real user prompt + all responses until
   * the next real prompt. Tool-result user rows and meta rows are NOT new turns.
   *
   * Each turn:
   *   promptText    – original prompt string
   *   timestamp     – ISO string from the user entry
   *   sessionId     – session UUID
   *   responseTexts – array of assistant text block strings
   *   tools         – [{ id, name, input }]
   *   toolResults   – [{ toolUseId, isError, content }]
   *   tokens        – { input, output, cacheCreate, cacheRead }
   *
   * Token dedup: same message.id is counted only once across the whole call.
   */
  function buildTurns(entries) {
    const turns = [];
    let current = null;
    const seenMsgIds = new Set(); // dedup across all turns

    for (const entry of entries) {
      if (isRealPrompt(entry)) {
        const { promptText, hasImage } = extractPrompt(entry.message);
        current = {
          promptText,
          hasImage,
          timestamp: entry.timestamp || null,
          sessionId: entry.sessionId || null,
          responseTexts: [],
          tools: [],
          toolResults: [],
          tokens: { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 },
        };
        turns.push(current);
        continue;
      }

      if (!current) continue;

      if (entry.type === 'assistant' && entry.message) {
        const msg = entry.message;

        // Collect content blocks
        if (Array.isArray(msg.content)) {
          for (const block of msg.content) {
            if (block.type === 'text' && block.text) {
              current.responseTexts.push(block.text);
            } else if (block.type === 'tool_use') {
              current.tools.push({ id: block.id, name: block.name, input: block.input });
            }
          }
        }

        // Count tokens, dedup by message.id
        if (msg.id && !seenMsgIds.has(msg.id) && msg.usage) {
          seenMsgIds.add(msg.id);
          const u = msg.usage;
          current.tokens.input     += u.input_tokens || 0;
          current.tokens.output    += u.output_tokens || 0;
          current.tokens.cacheCreate += u.cache_creation_input_tokens || 0;
          current.tokens.cacheRead += u.cache_read_input_tokens || 0;
        }
      } else if (
        entry.type === 'user' &&
        entry.message &&
        Array.isArray(entry.message.content)
      ) {
        // Tool results
        for (const block of entry.message.content) {
          if (block.type === 'tool_result') {
            const rawContent = block.content;
            const content = Array.isArray(rawContent)
              ? rawContent.map(c => c.text || '').join('\n')
              : (rawContent || '');
            current.toolResults.push({
              toolUseId: block.tool_use_id || null,
              isError: block.is_error === true,
              content,
            });
          }
        }
      }
    }

    return turns;
  }

  /**
   * Aggregate stats across all turns.
   * @returns {{ startTime, endTime, sessionCount, promptCount, tokens }}
   */
  function summarize(turns) {
    const zero = { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 };
    if (!turns.length) {
      return { startTime: null, endTime: null, sessionCount: 0, promptCount: 0, tokens: zero };
    }
    const sessionIds = new Set(turns.map(t => t.sessionId).filter(Boolean));
    const tokens = turns.reduce((acc, t) => ({
      input:       acc.input       + t.tokens.input,
      output:      acc.output      + t.tokens.output,
      cacheCreate: acc.cacheCreate + t.tokens.cacheCreate,
      cacheRead:   acc.cacheRead   + t.tokens.cacheRead,
    }), { ...zero });

    return {
      startTime:    turns[0].timestamp,
      endTime:      turns[turns.length - 1].timestamp,
      sessionCount: sessionIds.size,
      promptCount:  turns.length,
      tokens,
    };
  }

  window.Parser = { parseJsonl, buildTurns, summarize };
})();

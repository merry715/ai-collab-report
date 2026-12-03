(function () {
  'use strict';

  const SHELL_TOOLS = ['Bash', 'PowerShell'];

  // System-injected user message patterns that are NOT real user prompts
  const META_TAG_RE = /^<(local-command-caveat|command-name|command-message|local-command-stdout|local-command-stderr|system-reminder)/;
  const INTERRUPTED_RE = /^\[Request interrupted by user/;

  // Single-line shell commands typed as prompts (no Korean, starts with known CLI tool)
  const USER_COMMAND_RE = /^(git|npm|npx|yarn|node|python3?|pip3?|claude|curl|wget|ls|mkdir|cp|mv|rm|cat|touch|chmod|export|source|bash|sh)\s/i;

  function isUserCommand(text) {
    if (!text || text.includes('\n')) return false;
    if (!USER_COMMAND_RE.test(text)) return false;
    // "git 명령어를 어떻게?" — second word starts with Korean → question, not a command
    const secondWord = text.split(/\s+/)[1] || '';
    if (/^[가-힣]/.test(secondWord)) return false;
    return true;
  }

  // Returns true | 'interrupted' | 'userCommand' | false
  function isRealPrompt(entry) {
    if (entry.isCompactSummary) return false;
    if (entry.isSidechain || entry.isMeta) return false;
    if (entry.type !== 'user' || !entry.message || entry.message.role !== 'user') return false;

    const content = entry.message.content;
    if (typeof content === 'string') {
      const trimmed = content.trimStart();
      if (META_TAG_RE.test(trimmed)) return false;
      if (INTERRUPTED_RE.test(trimmed)) return 'interrupted';
      if (isUserCommand(trimmed)) return 'userCommand';
      return true;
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
   * the next real prompt. Tool-result user rows, meta rows, and user-typed shell
   * commands (git, npm, claude, …) are NOT new turns.
   *
   * Each turn:
   *   promptText    – original prompt string
   *   timestamp     – ISO string from the user entry
   *   sessionId     – session UUID
   *   interrupted   – true if [Request interrupted by user] followed this turn
   *   compacted     – true if a compact_boundary event occurred during or at the end of this turn
   *   userCommands  – [{ command, output }] shell commands typed after this prompt
   *   responseTexts – array of assistant text block strings
   *   tools         – [{ id, name, input }]
   *   toolResults   – [{ toolUseId, isError, content }]
   *   tokens        – { input, output, cacheCreate, cacheRead }
   *   calls         – [{ input, output, cacheCreate, cacheRead, context }] per API call
   *   peakContext   – max context (input+cacheCreate+cacheRead) across calls in this turn
   *   callCount     – number of unique API calls in this turn
   *
   * Token dedup: same message.id is counted only once across the whole call.
   */
  function buildTurns(entries) {
    const turns = [];
    let current = null;
    let pendingUCIndex = null; // index into current.userCommands waiting for Bash tool
    const seenMsgIds = new Set(); // dedup across all turns
    let nextTurnCompacted = false; // compact_boundary before first turn (edge case)
    let nextTurnCompactInfo = null;

    for (const entry of entries) {
      // Detect auto-compact event
      if (entry.type === 'system' && entry.subtype === 'compact_boundary') {
        const info = entry.compactMetadata || null;
        if (current) {
          // Compact happened during this turn — mark it here
          current.compacted = true;
          current.compactInfo = info;
        } else {
          // Compact before any turn started (edge case)
          nextTurnCompacted = true;
          nextTurnCompactInfo = info;
        }
        continue;
      }

      const promptKind = isRealPrompt(entry);

      if (promptKind === 'interrupted') {
        if (current) current.interrupted = true;
        continue;
      }

      if (promptKind === 'userCommand') {
        if (current) {
          const { promptText } = extractPrompt(entry.message);
          current.userCommands.push({ command: promptText, output: null });
          pendingUCIndex = current.userCommands.length - 1;
        }
        continue;
      }

      if (promptKind === true) {
        const { promptText, hasImage } = extractPrompt(entry.message);
        pendingUCIndex = null;
        current = {
          promptText,
          hasImage,
          timestamp: entry.timestamp || null,
          sessionId: entry.sessionId || null,
          interrupted: false,
          compacted: nextTurnCompacted,
          compactInfo: nextTurnCompactInfo,
          userCommands: [],
          responseTexts: [],
          tools: [],
          toolResults: [],
          tokens: { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 },
          calls: [],
          peakContext: 0,
          callCount: 0,
        };
        nextTurnCompacted = false;
        nextTurnCompactInfo = null;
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
              // Link first Bash tool_use to pending user command
              if (SHELL_TOOLS.includes(block.name) && pendingUCIndex !== null) {
                current.userCommands[pendingUCIndex]._toolUseId = block.id;
                pendingUCIndex = null;
              }
            }
          }
        }

        // Count tokens, dedup by message.id
        if (msg.id && !seenMsgIds.has(msg.id) && msg.usage) {
          seenMsgIds.add(msg.id);
          const u = msg.usage;
          const inp = u.input_tokens || 0;
          const out = u.output_tokens || 0;
          const cc  = u.cache_creation_input_tokens || 0;
          const cr  = u.cache_read_input_tokens || 0;
          const ctx = inp + cc + cr;
          current.tokens.input       += inp;
          current.tokens.output      += out;
          current.tokens.cacheCreate += cc;
          current.tokens.cacheRead   += cr;
          current.calls.push({ input: inp, output: out, cacheCreate: cc, cacheRead: cr, context: ctx });
          if (ctx > current.peakContext) current.peakContext = ctx;
          current.callCount++;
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

    // Link user command outputs via their Bash tool's tool_result
    for (const turn of turns) {
      for (const uc of turn.userCommands) {
        if (uc._toolUseId) {
          const result = turn.toolResults.find(r => r.toolUseId === uc._toolUseId);
          if (result) uc.output = result.content;
          delete uc._toolUseId;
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

  /**
   * Merge multiple JSONL texts (one per session) into a single turn array sorted by timestamp.
   * @param {string[]} jsonlTexts
   * @returns {{ turns: object[], skippedLines: number }}
   */
  function mergeSessions(jsonlTexts) {
    var allTurns = [];
    var totalSkipped = 0;
    (jsonlTexts || []).forEach(function (text) {
      var result = parseJsonl(text);
      totalSkipped += result.skippedLines;
      allTurns = allTurns.concat(buildTurns(result.entries));
    });
    allTurns.sort(function (a, b) {
      return (a.timestamp || '').localeCompare(b.timestamp || '');
    });
    return { turns: allTurns, skippedLines: totalSkipped };
  }

  window.Parser = { parseJsonl, buildTurns, summarize, mergeSessions };
})();

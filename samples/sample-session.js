// Step 5에서 실제 세션으로 교체 예정
(function () {
  function u(content, sid, ts) {
    return JSON.stringify({ type: 'user', message: { role: 'user', content: content }, sessionId: sid, timestamp: ts });
  }
  function a(content, id, usage, sid, ts) {
    return JSON.stringify({ type: 'assistant', message: { role: 'assistant', id: id, content: content, usage: usage }, sessionId: sid, timestamp: ts });
  }
  function interrupted(sid, ts) {
    return JSON.stringify({ type: 'user', message: { role: 'user', content: '[Request interrupted by user for tool use]' }, sessionId: sid, timestamp: ts });
  }
  function toolResult(toolUseId, content, isError, sid, ts) {
    return u([{ type: 'tool_result', tool_use_id: toolUseId, content: content, is_error: isError || false }], sid, ts);
  }

  // ── Session 1: 2026-11-28, sess-a1b2c3d4 ──────────────────────────────────
  var S1 = 'sess-a1b2c3d4';
  var U1 = { input_tokens: 1240, output_tokens: 490, cache_creation_input_tokens: 820, cache_read_input_tokens: 0 };
  var U2 = { input_tokens: 2380, output_tokens: 630, cache_creation_input_tokens: 0, cache_read_input_tokens: 1240 };
  var U3 = { input_tokens: 3050, output_tokens: 410, cache_creation_input_tokens: 0, cache_read_input_tokens: 2380 };
  var U4 = { input_tokens: 1860, output_tokens: 320, cache_creation_input_tokens: 0, cache_read_input_tokens: 3050 };
  var U5 = { input_tokens: 1700, output_tokens: 280, cache_creation_input_tokens: 0, cache_read_input_tokens: 1860 };

  // Turn 1 ─ 계획 (INTENTION_RE: "만들 거야")
  var t1 = [
    u('AI 협업 리포트 앱을 만들 거야. 어떻게 파일 구조를 설계해 줘.', S1, '2026-11-28T09:00:00.000Z'),
    a([{ type: 'text', text: '파일 구조를 다음과 같이 잡겠습니다.\n\n- index.html: 앱 진입점\n- js/parser.js: JSONL 파싱 및 턴 나누기\n- js/classifier.js: 단계 분류 (계획·구현·검증·오류 수정·기타)\n- js/render.js: 화면 그리기 (SVG 포함)\n- css/style.css: 스타일\n\n각 파일을 순서대로 만들겠습니다. 먼저 parser.js부터 시작하는 것이 좋겠습니다.' }],
      'msg_p1', U1, S1, '2026-11-28T09:01:30.000Z'),
  ];

  // Turn 2 ─ 구현 (동사: "만들어")
  var t2 = [
    u('index.html과 js/parser.js를 만들어 줘.', S1, '2026-11-28T09:05:00.000Z'),
    a([
      { type: 'text', text: 'index.html과 parser.js를 작성하겠습니다.' },
      { type: 'tool_use', id: 'tu_w1', name: 'Write', input: { file_path: 'index.html', content: '<!DOCTYPE html><html lang="ko">...</html>' } },
    ], 'msg_i1', U2, S1, '2026-11-28T09:05:30.000Z'),
    toolResult('tu_w1', 'File written successfully', false, S1, '2026-11-28T09:05:45.000Z'),
    a([
      { type: 'tool_use', id: 'tu_w2', name: 'Write', input: { file_path: 'js/parser.js', content: '(function () { \'use strict\'; ... })();' } },
    ], 'msg_i2', U2, S1, '2026-11-28T09:05:50.000Z'),
    toolResult('tu_w2', 'File written successfully', false, S1, '2026-11-28T09:06:00.000Z'),
    a([{ type: 'text', text: 'index.html과 parser.js를 완성했습니다. JSONL 파싱과 턴 나누기 로직이 포함돼 있습니다.' }],
      'msg_i3', U2, S1, '2026-11-28T09:06:30.000Z'),
  ];

  // Turn 3 ─ 검증 (동사: "실행해") + 실패한 명령(is_error)
  var t3 = [
    u('테스트를 실행해 줘.', S1, '2026-11-28T09:15:00.000Z'),
    a([
      { type: 'text', text: '테스트를 실행하겠습니다.' },
      { type: 'tool_use', id: 'tu_b1', name: 'Bash', input: { command: 'node tests/test.html' } },
    ], 'msg_t1', U2, S1, '2026-11-28T09:15:15.000Z'),
    toolResult('tu_b1',
      'Error: Cannot find module \'../js/parser.js\'\nReferenceError: Parser is not defined\n    at Object.<anonymous> (tests/test.html:92:3)',
      true, S1, '2026-11-28T09:15:20.000Z'),
    a([{ type: 'text', text: 'parser.js 경로 문제가 있습니다. script src 경로를 수정해야 합니다.' }],
      'msg_t2', U2, S1, '2026-11-28T09:15:40.000Z'),
  ];

  // Turn 4 ─ 오류 수정 (직전 턴 is_error) + 커밋 1
  var t4 = [
    u('에러를 고쳐 줘.', S1, '2026-11-28T09:20:00.000Z'),
    a([
      { type: 'text', text: 'script src 경로를 수정하겠습니다.' },
      { type: 'tool_use', id: 'tu_e1', name: 'Edit', input: { file_path: 'js/parser.js', old_string: '../js/parser', new_string: 'js/parser' } },
    ], 'msg_f1', U3, S1, '2026-11-28T09:20:20.000Z'),
    toolResult('tu_e1', 'Edit applied successfully', false, S1, '2026-11-28T09:20:35.000Z'),
    a([
      { type: 'tool_use', id: 'tu_b2', name: 'Bash', input: { command: 'git commit -m "Step 1: 파서 구현"' } },
    ], 'msg_f2', U3, S1, '2026-11-28T09:20:45.000Z'),
    toolResult('tu_b2', '[main abc1234] Step 1: 파서 구현\n 2 files changed, 85 insertions(+)', false, S1, '2026-11-28T09:20:50.000Z'),
    a([{ type: 'text', text: '경로 오류를 수정했습니다. 커밋도 완료했습니다.' }],
      'msg_f3', U3, S1, '2026-11-28T09:21:00.000Z'),
  ];

  // Turn 5 ─ 기타 (문서 대상: README.md)
  var t5 = [
    u('README.md에 프로젝트 소개를 추가해 줘.', S1, '2026-11-28T09:40:00.000Z'),
    a([
      { type: 'tool_use', id: 'tu_w3', name: 'Write', input: { file_path: 'README.md', content: '# AI 협업 과정 리포트 생성기\n\nClaude Code 세션 기록...' } },
    ], 'msg_d1', U4, S1, '2026-11-28T09:40:20.000Z'),
    toolResult('tu_w3', 'File written successfully', false, S1, '2026-11-28T09:40:30.000Z'),
    a([{ type: 'text', text: 'README.md를 작성했습니다. 프로젝트 소개와 실행 방법이 포함돼 있습니다.' }],
      'msg_d2', U4, S1, '2026-11-28T09:40:45.000Z'),
  ];

  // ── Session 2: 2026-11-29, sess-d4e5f6g7 ──────────────────────────────────
  var S2 = 'sess-d4e5f6g7';
  var V1 = { input_tokens: 980, output_tokens: 540, cache_creation_input_tokens: 1200, cache_read_input_tokens: 0 };
  var V2 = { input_tokens: 2810, output_tokens: 730, cache_creation_input_tokens: 0, cache_read_input_tokens: 2400 };
  var V3 = { input_tokens: 3200, output_tokens: 185, cache_creation_input_tokens: 0, cache_read_input_tokens: 2810 };

  // Turn 6 ─ 계획 (동사: "어떻게") + 중단(interrupted)
  var t6 = [
    u('classifier.js를 어떻게 구현할지 계획해 줘.', S2, '2026-11-29T10:00:00.000Z'),
    a([
      { type: 'text', text: '분류기를 다음 방식으로 구현하겠습니다:\n1. 단계별 키워드 사전 구축\n2. 패턴 매칭으로 각 단계 판별\n3. 의사결정 지점 감지 (방향 전환 키워드 + git reset)' },
      { type: 'tool_use', id: 'tu_r1', name: 'Read', input: { file_path: 'docs/PRD.md' } },
    ], 'msg_p2', V1, S2, '2026-11-29T10:00:40.000Z'),
    toolResult('tu_r1', '## 핵심 기능\nF-02: 단계별 분류 (계획·구현·검증·오류 수정·기타)...', false, S2, '2026-11-29T10:00:52.000Z'),
    interrupted(S2, '2026-11-29T10:00:55.000Z'),
  ];

  // Turn 7 ─ 의사결정 + 구현 (키워드: "아니"/"말고", 직전 중단) + 커밋 2
  var t7 = [
    u('아니, 그 방법 말고 더 단순하게 구현해 줘. 긴 키워드 목록 대신 position-based 동사 탐지만 써.', S2, '2026-11-29T10:05:00.000Z'),
    a([
      { type: 'text', text: '알겠습니다. position-based 방식으로 단순하게 구현합니다.' },
      { type: 'tool_use', id: 'tu_e2', name: 'Edit', input: { file_path: 'js/classifier.js', old_string: '// 키워드 사전', new_string: '// position-based 동사 탐지' } },
    ], 'msg_i4', V2, S2, '2026-11-29T10:05:30.000Z'),
    toolResult('tu_e2', 'Edit applied successfully', false, S2, '2026-11-29T10:05:45.000Z'),
    a([
      { type: 'tool_use', id: 'tu_b3', name: 'Bash', input: { command: 'git commit -m "Step 2: 분류기 구현"' } },
    ], 'msg_i5', V2, S2, '2026-11-29T10:06:00.000Z'),
    toolResult('tu_b3', '[main def5678] Step 2: 분류기 구현\n 1 file changed, 122 insertions(+), 3 deletions(-)', false, S2, '2026-11-29T10:06:10.000Z'),
    a([{ type: 'text', text: 'classifier.js 구현 완료. position-based 동사 탐지 방식으로 단순하게 작성했습니다. 커밋도 완료.' }],
      'msg_i6', V2, S2, '2026-11-29T10:06:30.000Z'),
  ];

  // Turn 8 ─ 검증 (동사: "확인해")
  var t8 = [
    u('모든 테스트를 확인해 줘.', S2, '2026-11-29T10:20:00.000Z'),
    a([
      { type: 'tool_use', id: 'tu_b4', name: 'Bash', input: { command: 'node tests/run.js' } },
    ], 'msg_v1', V3, S2, '2026-11-29T10:20:15.000Z'),
    toolResult('tu_b4', '50 passed, 0 failed\nAll suites green.', false, S2, '2026-11-29T10:20:20.000Z'),
    a([{ type: 'text', text: '모든 테스트 통과. 50개 케이스 모두 성공했습니다.' }],
      'msg_v2', V3, S2, '2026-11-29T10:20:35.000Z'),
  ];

  window.SAMPLE_SESSIONS = [
    t1.concat(t2, t3, t4, t5).join('\n'),
    t6.concat(t7, t8).join('\n'),
  ];
})();

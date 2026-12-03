# 성능 측정 결과

측정일: 2026-12-03 · 환경: Windows 11 / Node.js (브라우저 shim)

## 원본 세션 (8개, 총 8.43 MB / 2,804 줄)

현재 세션(Step 7-4)을 제외한 Step 0 ~ Step 7 세션 8개 기준.  
각 단계 3회 평균.

| 단계 | 시간 (ms) |
|------|----------|
| parse (parseJsonl + buildTurns) | 45 |
| classify (classifyTurns) | 2 |
| diagnose | 2 |
| toMarkdown | 2 |
| **전체** | **54** |

- 턴 수: 32
- 세션 수: 8
- 감지 패턴: P1, P4

## 샘플 세션 (samples/sample-session.js, 1,162 KB / 1,884 줄)

| 단계 | 시간 (ms) |
|------|----------|
| parse (parseJsonl + buildTurns) | 3 |
| classify (classifyTurns) | 1 |
| diagnose | 0 |
| toMarkdown | 1 |
| **전체** | **5** |

- 턴 수: 32 (원본과 동일)

## 비고

- 원본 대비 샘플은 용량이 약 86% 감소(8.43 MB → 1.16 MB), parse 단계가 15× 빠름.
- classify / diagnose / toMarkdown은 입력 크기와 무관하게 턴 수(32개)에 비례하므로 차이 미미.
- 브라우저 환경에서는 JS 엔진 최적화로 추가 단축 가능.

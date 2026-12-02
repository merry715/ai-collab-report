'use strict';
const fs = require('fs');
const window = {};
eval(fs.readFileSync('js/classifier.js', 'utf8')); // eslint-disable-line no-eval
const C = window.Classifier;

function t(text) {
  return C.classifyTurns([{
    promptText: text, tools: [], toolResults: [], userCommands: [], interrupted: false,
  }])[0];
}

var checks = [
  ['만들 거야 -> 계획',          t('순수 HTML로 앱을 만들 거야.').stage === '계획'],
  ['하려고 해 -> 계획',          t('구현하려고 해.').stage === '계획'],
  ['README + 추가해 -> 기타',    t('README.md에 추가해 줘.').stage === '기타'],
  ['README + 수정해 -> 기타',    t('README.md를 수정해 줘.').stage === '기타'],
  ['PRD + 구현해 -> 구현',       t('docs/PRD.md의 기능을 구현해 줘.').stage === '구현'],
  ['점검해 먼저 -> 검증',        t('점검해 줘. 문제있으면 고쳐 줘.').stage === '검증'],
  ['수정해 먼저 -> 오류수정',     t('수정해 줘. 그리고 추가해 줘.').stage === '오류 수정'],
  ['분석해 -> 검증',             t('@app.js 구현되어 있는지 분석해 줘.').stage === '검증'],
  ['error -> 오류수정',          t('There is an error.').stage === '오류 수정'],
  ['prefix != fix',              t('Add a prefix.').stage !== '오류 수정'],
  ['testing != test',            t('testing the feature').stage === '기타'],
  ['바꾸고 -> 오류수정',          t('규칙을 바꾸고 싶어.').stage === '오류 수정'],
  ['어떻게 -> 계획',             t('어떻게 설계할지 추천해 줘.').stage === '계획'],
  ['고쳐 -> 오류수정',           t('에러가 나서 고쳐 줘.').stage === '오류 수정'],
];

var pass = 0, fail = 0;
checks.forEach(function(pair) {
  var label = pair[0], ok = pair[1];
  if (ok) { pass++; console.log('OK  ' + label); }
  else     { fail++; console.log('FAIL ' + label); }
});
console.log('\n' + pass + '/' + (pass + fail) + ' pass');

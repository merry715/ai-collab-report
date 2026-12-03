'use strict';
const fs   = require('fs');
const path = require('path');

// Minimal browser stubs
global.window = global;

let _failCount = 0;
global.document = {
  getElementById: () => ({
    appendChild(el) {
      if (el._isSummary && el._text) process.stdout.write(el._text + '\n');
    },
  }),
  createElement() {
    const el = { _text: '', _class: '', _isSummary: false, style: {}, innerHTML: '', children: [] };
    el.appendChild = function (child) {
      this.children.push(child);
      if (child._class === 'fail') {
        _failCount++;
        process.stdout.write('  ✗ ' + child._text + '\n');
      }
    };
    Object.defineProperty(el, 'className', {
      set(v) { el._class = v; if (v === 'summary') el._isSummary = true; },
      get() { return el._class; },
    });
    Object.defineProperty(el, 'textContent', {
      set(v) { el._text = v; },
      get() { return el._text; },
    });
    return el;
  },
};

const ROOT = path.join(__dirname, '..');
// eslint-disable-next-line no-eval
eval(fs.readFileSync(path.join(ROOT, 'js/parser.js'), 'utf8'));
// eslint-disable-next-line no-eval
eval(fs.readFileSync(path.join(ROOT, 'js/classifier.js'), 'utf8'));
// eslint-disable-next-line no-eval
eval(fs.readFileSync(path.join(ROOT, 'js/diagnostics.js'), 'utf8'));
// eslint-disable-next-line no-eval
eval(fs.readFileSync(path.join(ROOT, 'js/export.js'), 'utf8'));
// eslint-disable-next-line no-eval
eval(fs.readFileSync(path.join(ROOT, 'js/summarizer.js'), 'utf8'));

let _asyncTestsPromise = null;
global.__registerAsyncTestsPromise = function (p) { _asyncTestsPromise = p; };

const html = fs.readFileSync(path.join(__dirname, 'test.html'), 'utf8');
const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
// eslint-disable-next-line no-eval
eval(inlineScripts[inlineScripts.length - 1][1]);

(_asyncTestsPromise instanceof Promise ? _asyncTestsPromise : Promise.resolve()).then(function () {
  process.exit(_failCount > 0 ? 1 : 0);
});

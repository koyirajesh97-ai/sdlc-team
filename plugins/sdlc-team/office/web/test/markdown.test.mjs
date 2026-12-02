import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markdown } from '../src/md.js';

test('renders headings, checklists, formatting and literal code', () => {
  const source = '# Work\n\n- [x] **Complete**\n- *Review* `<value>`\n\n```\n<example>\n```';
  assert.equal(markdown(source), [
    '<h1>Work</h1>',
    '<ul>',
    '<li>☑ <strong>Complete</strong></li>',
    '<li><em>Review</em> <code>&lt;value&gt;</code></li>',
    '</ul>',
    '<pre><code>&lt;example&gt;</code></pre>',
  ].join('\n'));
});

test('escapes text and attribute data separately', () => {
  assert.equal(
    markdown('["Plan" & notes](detail.md)\n\n![A "chart"](chart**draft**.png)', 'docs/sdlc/a"b/ticket.md'),
    '<p><a href="#" data-doc="docs/sdlc/a&quot;b/detail.md">&quot;Plan&quot; &amp; notes</a></p>\n' +
      '<p><img alt="A &quot;chart&quot;" src="/api/file?path=docs%2Fsdlc%2Fa%22b%2Fchart**draft**.png"></p>',
  );
});

test('keeps approved links and omits unsupported destinations', () => {
  assert.equal(markdown(
    'Read [**docs**](https://example.org/?x=1&y=2) or [local](../plan.md).\n\n' +
    '[remote](//example.org) [mail](mailto:owner@example.org) [outside](../../../README.md) ![chart](https://example.org/image.png)',
    'docs/sdlc/reports/ticket.md',
  ), '<p>Read <a href="https://example.org/?x=1&amp;y=2" target="_blank" rel="noopener noreferrer"><strong>docs</strong></a> or ' +
    '<a href="#" data-doc="docs/sdlc/plan.md">local</a>.</p>\n<p>remote mail outside chart</p>');
});

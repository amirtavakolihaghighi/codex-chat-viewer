'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  { randomUUID } = require('node:crypto');
module.exports = function (home) {
  const projects = ['atlas-web', 'design-system', 'api-gateway', 'notes-app'];
  const titles = [
    'Refine the onboarding flow',
    'Fix token refresh on session expiry',
    'Build a responsive command palette',
    'Add keyboard shortcuts to the editor',
    'Audit the billing page for accessibility',
    'Update typography and spacing tokens',
    'Trace intermittent webhook failures',
    'Implement offline draft recovery',
    'Optimize image delivery on mobile',
    'Document the component library',
    'Migrate API routes to v2',
    'Export notes as Markdown',
    'Review the release checklist',
    'Improve form validation feedback',
    'Add retry logic for network requests',
    'Investigate sync conflicts',
  ];
  const ids = titles.map(() => randomUUID());
  [...titles, 'Accessibility reviewer'].forEach((title, i) => {
    const p = [0, 2, 1, 3][i % 4],
      id = ids[i] || randomUUID(),
      cwd = path.join(home, 'projects', projects[p]);
    const archived = i === 14,
      folder = path.join(home, archived ? 'archived_sessions' : 'sessions/2026/12');
    fs.mkdirSync(folder, { recursive: true });
    fs.mkdirSync(cwd, { recursive: true });
    const stamp =
      Date.now() - [0.15, 1, 2.4, 4, 19, 24, 27, 42, 49, 56, 94, 105, 127, 138, 178, 231, 0.2][i] * 3600000;
    const rows = [];
    function record(type, payload) {
      rows.push(
        JSON.stringify({ timestamp: new Date(stamp + rows.length * 5000).toISOString(), type, payload })
      );
    }
    function item(type, data) {
      record('event_msg', { type: 'item_completed', item: { type, ...data } });
    }
    record('session_meta', {
      id,
      cwd,
      originator: i % 2 ? 'codex_vscode' : 'vscode_agent_host',
      cli_version: 'demo',
      git: { branch: 'main' },
      ...(i === 16 ? { parent_thread_id: ids[0], agent_nickname: 'Reviewer' } : {}),
    });
    record('turn_context', { model: 'gpt-5.4', effort: 'high' });
    item('UserMessage', {
      content: [
        { text: title + '. Check the current implementation first and cover the changes with tests.' },
      ],
    });
    item('AgentMessage', {
      phase: 'commentary',
      content: [{ text: 'I’ll check the existing behavior and look for related tests.' }],
    });
    item('CommandExecution', {
      command: ['git status --short'],
      status: 'completed',
      aggregated_output: 'Working tree clean',
    });
    item('CommandExecution', {
      command: ['npm test'],
      status: 'completed',
      aggregated_output: '24 tests passed',
    });
    item('FileChange', {
      changes: {
        ['src/' + ['onboarding', 'auth', 'palette', 'editor'][i % 4] + '.ts']: {
          type: 'update',
          unified_diff:
            '@@ -4,1 +4,2 @@\n-const ready = false;\n+const ready = validate(state);\n+render(ready);',
        },
      },
      status: 'completed',
    });
    if (i === 0)
      item('SubAgentActivity', { kind: 'Review', agent_thread_id: ids[16], agent_path: '/reviewer' });
    item('AgentMessage', {
      phase: 'final_answer',
      content: [
        {
          text:
            [
              'Simplified the first-run experience from four steps to two. Returning users can now skip setup.',
              'The client now refreshes expired sessions before retrying the original request.',
              'Added a searchable palette with arrow-key navigation and focus restoration.',
              'Added shortcuts for creating, saving and switching notes.',
            ][i % 4] + '\n\n**Verification**\n\n- All 24 tests pass.\n- Checked the keyboard-only flow.',
        },
      ],
    });
    record('token_usage_record', {
      usage: { input_tokens: 7000 + i * 500, output_tokens: 800, total_tokens: 7800 + i * 500 },
    });
    record('event_msg', { type: 'task_complete', duration_ms: 45000 });
    fs.writeFileSync(path.join(folder, 'rollout-' + id + '.jsonl'), rows.join('\n') + '\n');
    fs.appendFileSync(
      path.join(home, 'session_index.jsonl'),
      JSON.stringify({ id, thread_name: title }) + '\n'
    );
    fs.utimesSync(path.join(folder, 'rollout-' + id + '.jsonl'), new Date(stamp), new Date(stamp));
  });
};

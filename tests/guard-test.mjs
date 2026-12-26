// 執行：node --test tests/guard-test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decide } from '../scripts/guard-rules.mjs';

const GUARD = fileURLToPath(new URL('../scripts/guard.sh', import.meta.url));
// 專案要放在系統暫存目錄以外，否則「專案外」與「暫存區」會混在一起；所以把暫存目錄指到沙盒裡
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'shan-guard-'));
const PROJECT = path.join(SANDBOX, 'work', 'app');
const TEMP = path.join(SANDBOX, 'temp');
fs.mkdirSync(path.join(PROJECT, '.git'), { recursive: true });
fs.mkdirSync(TEMP);
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

Object.assign(process.env, { TEMP, TMP: TEMP, TMPDIR: TEMP });
process.env.HOME ??= os.homedir(); // PowerShell 不會設定

// 從 PowerShell 執行時，bash 可能是 WSL 的，讀不到 D:/ 這種路徑；改用 Git 附的
const gitRoot = () => path.resolve(spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim(), '../../..');
const BASH = process.platform === 'win32' ? path.join(gitRoot(), 'bin', 'bash.exe') : 'bash';

// guard.sh 的過濾樣式；凡是該擋的指令都必須先通過它，否則規則根本不會執行
const MAYBE = new RegExp(fs.readFileSync(GUARD, 'utf8').match(/^MAYBE='(.+)'$/m)[1], 'i');

const cases = (label, expected, tool, commands) => {
  for (const command of commands) {
    test(`${label}（${tool}）：${JSON.stringify(command)}`, () => {
      const reason = decide({ tool_name: tool, tool_input: { command }, cwd: PROJECT }, PROJECT);
      assert.equal(Boolean(reason), expected, reason);
      if (expected) assert.match(JSON.stringify({ tool_input: { command } }), MAYBE, 'guard.sh 會漏掉這個指令');
    });
  }
};

/** 照 Claude Code 的方式，以行程和 stdin 執行 hook。 */
const runHook = (stdin) => spawnSync(BASH, [GUARD.replace(/\\/g, '/')], {
  input: stdin, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: PROJECT },
});

cases('擋 push', true, 'Bash', [
  'git push',
  'cd x && git push origin main',
  'git push --force',
  // 以下寫法都繞過了舊護欄
  'echo hi\ngit push',
  'git -c a=b push',
  'git --no-pager push',
  'git -C "a b" push',
  'bash -c "git push"',
  // 其他常見的包法
  'GIT_TRACE=1 git push',
  'sudo -E git push',
  'timeout 30 git push',
  'if true; then git push; fi',
  'echo $(git push)',
  'echo "`git push`"',
  'git status & git push',
  'git \\\n  push',
  "bash <<'EOF'\ngit push\nEOF",
  '"/c/Program Files/Git/bin/git.exe" push',
]);
cases('擋 push', true, 'PowerShell', ['git push', '& git push', 'git add . ; git.exe push', 'pwsh -NoProfile -Command "git push"', 'if ($?) { git push }']);
cases('放行一般 git', false, 'Bash', [
  'git log', 'git status 2>&1 | head', 'git stash push -m wip', 'git commit -m "feat: x"', 'git reset --soft HEAD~1',
  'git clean -nd', 'git clean -fdn', 'echo "git push"', "grep -rn 'git push' docs", '# git push', 'git log --grep=push',
]);

cases('擋跳過檢查', true, 'Bash', [
  'git commit --no-verify -m x', 'git commit -n -m x', 'git commit -anm x', 'git commit -m x -n', 'git -c core.hooksPath=/dev/null commit -m x',
]);
cases('訊息提到關鍵字不誤擋', false, 'Bash', [
  'git commit -m "explain --no-verify"', // 舊護欄會誤擋
  'git commit -m "docs: tell users to git push"',
  'git commit -mnote',
  'git commit -m "$(cat <<\'EOF\'\ndocs: how to release\n\ngit push\nrm -rf /\nEOF\n)"',
]);
cases('訊息提到關鍵字不誤擋', false, 'PowerShell', ["git commit -m @'\ndocs: release\n\ngit push\n'@"]);

cases('擋丟棄未 commit 的內容', true, 'Bash', ['git reset --hard', 'git reset --hard HEAD~1', 'git clean -fdx', 'git clean -d --force']);

cases('擋危險刪除', true, 'Bash', [
  'rm -rf .git', 'rm -r ./.git/hooks', 'rm -rf .', 'rm -rf *', 'rm -rf ..', 'rm -rf /', 'rm -rf ~', 'rm -rf "$HOME/x"',
  'rm -fr ../other', 'cd .. && rm -rf other', 'rm --recursive ../other', 'cmd /c "rd /s /q ..\\other"',
]);
cases('擋危險刪除', true, 'PowerShell', [
  'Remove-Item -Recurse -Force .git', 'Remove-Item ..\\other -Recurse', 'rm -r -fo ..', 'ri -Path ..\\a,build -Recurse', 'Remove-Item -Recurse $env:USERPROFILE',
]);
cases('放行專案內與暫存區的刪除', false, 'Bash', [
  'rm -rf target', 'rm -rf build/*', 'rm -f ../a.txt', `rm -rf "${TEMP.replace(/\\/g, '/')}/copy"`, 'rm -rf "$UNKNOWN_DIR/x"',
  `rm -rf "${TEMP.replace(/\\/g, '/')}/copy/.git"`,
]);
cases('放行專案內與暫存區的刪除', false, 'PowerShell', [
  'Remove-Item -Recurse -Force target', 'Remove-Item -Recurse target -ErrorAction Ignore', `Remove-Item -Recurse "${TEMP}\\copy"`,
]);

// 以下是 2026-12-26 審查找到的漏擋與誤擋，只收平常真的會寫出來的
cases('擋 push', true, 'Bash', [
  'cmd //c "git push"', 'git push>push.log', "git commit -m $'fix: don\\'t crash' && git push", 'gh repo create demo --public --source=. --push',
]);
cases('擋 push', true, 'PowerShell', ['$out = git push 2>&1', '$null = git push', '$out=git push', '[string]$out = git push', 'git status <# 說明 #>; git push']);
cases('放行一般指令', false, 'Bash', [
  "cat > a.md <<'END-DOC'\ngit push\nEND-DOC", 'cat > a.md <<\\EOF\ngit push\nEOF', 'gh repo create demo --public', "git commit -m $'docs: a\\n\\ngit push'",
]);
cases('放行一般指令', false, 'PowerShell', ["$msg = 'git push'", '$out = git status']);

cases('擋一次丟棄整個工作區的修改', true, 'Bash', [
  'git restore .', 'git restore --staged --worktree .', 'git restore --source=HEAD~1 .', 'git checkout .', 'git checkout -- .', 'git checkout HEAD -- .',
  'git checkout -f main', 'git switch --discard-changes main', 'git stash clear',
]);
cases('放行指名檔案的還原與切換分支', false, 'Bash', [
  'git restore src/a.js', 'git restore --staged .', 'git restore -S .', 'git checkout -- src/a.js', 'git checkout -b feat/x', 'git checkout main', 'git switch -c feat/x', 'git stash pop',
]);

cases('擋危險刪除', true, 'Bash', [
  'rm -rf .git*', 'rm -rf .*', 'cmd //c "rd /s /q ..\\other"', 'cmd /c "rd /s/q ..\\other"', 'rm -rf ../other > /dev/null 2>&1',
  '(cd src/a && ls); rm -rf ../other', 'pushd src/a; popd; rm -rf ../other', 'cd src/a && ls && cd - && rm -rf ../other',
  'find ../other -type d -delete', 'find ../other -name x -exec rm -rf {} +', 'find ../other -type d | xargs rm -rf',
]);
cases('擋危險刪除', true, 'PowerShell', [
  '$r = Remove-Item -Recurse -Force ..\\other', 'Push-Location ..; Remove-Item -Recurse other', 'sl ..; Remove-Item -Recurse other',
  'Get-ChildItem ..\\other | Remove-Item -Recurse -Force', 'gci -Path .. -Directory | Where-Object { $_.Name -eq "x" } | Remove-Item -Recurse',
]);
cases('放行專案內的刪除', false, 'Bash', [
  'rm -rf build > /dev/null 2>&1', 'rm -rf build 2> /dev/null', 'rm -rf build &> /dev/null', 'rm -rf .cache*', '(cd .. && ls); rm -rf build', 'pushd ..; popd; rm -rf build',
  'find . -name node_modules -exec rm -rf {} +', 'find . -name "*.tmp" -delete', 'find src -type d -name bin | xargs rm -rf', 'find ../other -name "*.js"',
]);
cases('放行專案內的刪除', false, 'PowerShell', [
  'Remove-Item -Recurse build 2>$null', 'Push-Location ..; Pop-Location; Remove-Item -Recurse build', 'Get-ChildItem -Recurse -Directory -Filter bin | Remove-Item -Recurse -Force',
  'Get-ChildItem src -Include bin,obj -Recurse | Remove-Item -Recurse',
]);

// 驗收者會在暫存副本裡故意改壞程式，再用這些寫法還原
const COPY = `${TEMP.replace(/\\/g, '/')}/copy`;
cases('放行暫存副本裡的還原', false, 'Bash', [
  `cd ${COPY} && git checkout -q .`, `S=${COPY}; cd $S/mut; run(){ git checkout -q -- .; }`, `export S="${COPY}"; cd "\${S}"; git restore .`, `git -C ${COPY} restore .`,
  'W=$(mktemp -d); cd $W; git checkout .',
]);
cases('放行暫存副本裡的還原', false, 'PowerShell', [`$S = "${COPY}"; Set-Location $S; git restore .`]);
cases('離開副本後照樣擋', true, 'Bash', [
  `(cd ${COPY} && ls); git restore .`, `S=${COPY}; cd $S; cd "${PROJECT.replace(/\\/g, '/')}"; git checkout .`, 'S=src; cd $S; git restore .', '(cd $NOPE_DIR); git restore .',
]);
cases('變數指向專案以外時也擋', true, 'Bash', ['D=../other; rm -rf "$D"']);
cases('註解不誤擋', false, 'PowerShell', ['<#\ngit push\n#>\ngit status']);

test('從外層資料夾的 session 進入 repo 時，不能刪掉整個 repo', () => {
  const run = (cwd, projectDir, command) => decide({ tool_name: 'Bash', tool_input: { command }, cwd }, projectDir);
  const sub = path.join(PROJECT, 'src');
  assert.ok(run(PROJECT, path.dirname(PROJECT), 'rm -rf .'));
  assert.ok(run(sub, sub, 'rm -rf .'));
  assert.ok(run(sub, sub, 'rm -rf ..'));
  assert.equal(run(sub, sub, 'rm -rf ../build'), undefined);
});

test('hook 以行程執行時，輸出 Claude Code 認得的拒絕格式', () => {
  const r = runHook(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: PROJECT }));
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, 'PreToolUse');
  assert.equal(out.permissionDecision, 'deny');
  assert.match(out.permissionDecisionReason, /git push/);
});

test('hook 放行時沒有輸出', () => {
  const r = runHook(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: PROJECT }));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
});

test('護欄自己出錯時不擋，但會印出錯誤', () => {
  const r = runHook('not json, git push');
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /SyntaxError/);
});

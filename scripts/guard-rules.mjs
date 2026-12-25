// 護欄規則：push、跳過 commit 檢查，以及無法復原的刪除。
//
// 防的是失手，不是刻意繞過：把指令藏進腳本檔、變數或 git alias，這裡看不出來。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'pwsh', 'powershell', 'cmd']);
const WRAPPERS = new Set(['sudo', 'env', 'command', 'exec', 'nohup', 'time', 'timeout', 'xargs', 'nice']);
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}']);
const GIT_OPTS_WITH_VALUE = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix']);
const MAX_DEPTH = 5;

// --- 解析 ---

/** 拿掉 heredoc 與 PowerShell here-string 的內文；餵給 shell 執行的 heredoc 另外收進 scripts。 */
function stripHeredocs(text, isPwsh, scripts) {
  if (isPwsh) return text.replace(/@(['"])\r?\n[\s\S]*?\r?\n\1@/g, "''");
  const out = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    for (const m of lines[i].matchAll(/(?<!<)<<(-?)\s*(["']?)([A-Za-z_]\w*)\2/g)) {
      const body = [];
      const isEnd = (l) => (m[1] ? l.replace(/^\t+/, '') : l) === m[3];
      let j = i + 1;
      while (j < lines.length && !isEnd(lines[j])) body.push(lines[j++]);
      if (j >= lines.length) break; // 找不到結尾就不是 heredoc，照一般指令檢查
      const before = lines[i].slice(0, m.index).split(/[;&|(]/).pop().trim();
      if (SHELLS.has(baseName(before.split(/\s+/)[0]))) scripts.push(body.join('\n'));
      i = j;
    }
  }
  return out.join('\n');
}

/** 切成一個個簡單指令（字串陣列）。引號內是資料；$(...) 與反引號裡的指令收進 scripts。 */
function split(text, isPwsh, scripts, esc) {
  const commands = [];
  let words = [];
  let word = null;
  const add = (s) => { word = (word ?? '') + s; };
  const endWord = () => { if (word !== null) words.push(word); word = null; };
  const endCommand = () => { endWord(); if (words.length) commands.push(words); words = []; };

  /** 從 $( 之後讀到對應的 )，回傳結尾位置。 */
  const readSubshell = (from) => {
    let depth = 1;
    let quote = '';
    let i = from;
    for (; i < text.length; i++) {
      const c = text[i];
      if (c === esc && quote !== "'") { i++; continue; }
      if (quote) { if (c === quote) quote = ''; continue; }
      if (c === '"' || c === "'") quote = c;
      else if (c === '(') depth++;
      else if (c === ')' && --depth === 0) break;
    }
    scripts.push(text.slice(from, i));
    return i;
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === esc) {
      const next = text[i + 1];
      if (next === '\r' && text[i + 2] === '\n') i += 2;
      else if (next === '\n') i++;
      else { add(next ?? ''); i++; }
    } else if (c === "'") {
      add('');
      for (i++; i < text.length && text[i] !== "'"; i++) add(text[i]);
    } else if (c === '"') {
      add('');
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === esc && (isPwsh || '"\\$`\n'.includes(text[i + 1]))) add(text[++i] ?? '');
        else if (text[i] === '$' && text[i + 1] === '(') { i = readSubshell(i + 2); add('$()'); }
        else if (!isPwsh && text[i] === '`') {
          const end = text.indexOf('`', i + 1);
          if (end < 0) break;
          scripts.push(text.slice(i + 1, end));
          add('$()');
          i = end;
        } else add(text[i]);
      }
    } else if (c === '$' && text[i + 1] === '(') {
      i = readSubshell(i + 2);
      add('$()');
    } else if (!isPwsh && c === '`') {
      const end = text.indexOf('`', i + 1);
      if (end < 0) break;
      scripts.push(text.slice(i + 1, end));
      add('$()');
      i = end;
    } else if (c === '#' && word === null) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++;
    } else if (c === '&' && (text[i - 1] === '>' || text[i + 1] === '>')) {
      add(c); // 2>&1、&>file 是重新導向，不是分隔
    } else if (';|&\n(){}'.includes(c) && !((c === '{' || c === '}') && word !== null)) {
      endCommand();
    } else if (/\s/.test(c)) {
      endWord();
    } else add(c);
  }
  endCommand();
  return commands;
}

function baseName(word = '') {
  return word.replace(/\\/g, '/').split('/').pop().replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
}

/** 去掉環境變數指定、關鍵字與 sudo、env 這類外層，留下真正執行的指令。 */
function unwrap(words) {
  let w = [...words];
  let wrapped = false;
  while (w.length) {
    if (/^[A-Za-z_]\w*=/.test(w[0]) || KEYWORDS.has(w[0])) w.shift();
    else if (WRAPPERS.has(baseName(w[0]))) { w.shift(); wrapped = true; }
    else if (wrapped && /^(-|\d+[smhd]?$)/.test(w[0])) w.shift();
    else break;
  }
  return w;
}

// --- 規則：每條回傳拒絕理由，沒問題回傳 undefined ---

function checkGit(args) {
  let i = 0;
  let skipsHooks = false;
  while (i < args.length && args[i].startsWith('-')) {
    if (args[i] === '-c' && /^core\.hookspath=/i.test(args[i + 1] ?? '')) skipsHooks = true;
    i += GIT_OPTS_WITH_VALUE.has(args[i]) ? 2 : 1;
  }
  const sub = args[i];
  const rest = args.slice(i + 1);

  if (sub === 'push') return '不執行 git push。push 一律由使用者在自己的終端機執行；完成後請告訴使用者哪個分支可以 push。';

  if (sub === 'commit') {
    for (let j = 0; j < rest.length; j++) {
      const a = rest[j];
      if (a === '--') break;
      if (a === '--no-verify') skipsHooks = true;
      else if (['--message', '--file', '--author', '--date', '--template', '--trailer'].includes(a)) j++;
      else if (/^-[A-Za-z]/.test(a)) {
        // 短參數可以合寫（-anm "訊息"）；遇到要帶值的字母就停
        for (let k = 1; k < a.length; k++) {
          if (a[k] === 'n') skipsHooks = true;
          if ('mFCct'.includes(a[k])) { if (k === a.length - 1) j++; break; }
          if ('Su'.includes(a[k])) break;
        }
      }
    }
    if (skipsHooks) return '不跳過 commit 檢查（--no-verify、-n、core.hooksPath）。檢查沒過就修正內容或訊息。';
  }

  if (sub === 'reset' && rest.includes('--hard')) {
    return '不執行 git reset --hard，未 commit 的修改會永久消失。要退回已 commit 的內容請用 git revert；要暫存請用 git stash。';
  }

  if (sub === 'clean') {
    const has = (short, long) => rest.some((a) => a === long || (/^-[A-Za-z]+$/.test(a) && a.includes(short)));
    if (has('f', '--force') && !has('n', '--dry-run')) {
      return '不執行 git clean -f，未追蹤的檔案刪了無法復原。請指名刪除自己產生的檔案。';
    }
  }
}

/** 遞迴刪除的目標；不是遞迴刪除就回傳空陣列。 */
function recursiveDeleteTargets(name, args, isPwsh) {
  if (['rd', 'rmdir', 'del', 'erase'].includes(name) && args.some((a) => /^\/s$/i.test(a))) {
    return args.filter((a) => !/^\/[a-z]$/i.test(a));
  }
  const pwshNames = ['remove-item', 'ri', 'rm', 'rmdir', 'rd', 'del', 'erase'];
  if (name === 'remove-item' || (isPwsh && pwshNames.includes(name))) {
    if (!args.some((a) => /^-(r|re|rec|recu|recur|recurs|recurse)(:\$?true)?$/i.test(a))) return [];
    const targets = [];
    for (let i = 0; i < args.length; i++) {
      if (/^-(erroraction|ea|include|exclude|filter)$/i.test(args[i])) i++;
      else if (!args[i].startsWith('-')) targets.push(...args[i].split(','));
    }
    return targets.filter(Boolean);
  }
  if (name === 'rm') {
    const end = args.indexOf('--');
    const flags = end < 0 ? args : args.slice(0, end);
    if (!flags.some((a) => a === '--recursive' || /^-[A-Za-z]*[rR]/.test(a))) return [];
    return args.filter((a, i) => (end >= 0 && i > end) || !a.startsWith('-'));
  }
  return [];
}

const norm = (p) => {
  const s = path.resolve(p).replace(/\\/g, '/').replace(/(.)\/+$/, '$1');
  return process.platform === 'win32' ? s.toLowerCase() : s;
};
const isInside = (child, parent) => child !== parent && child.startsWith(parent.endsWith('/') ? parent : `${parent}/`);

/** 轉成絕對路徑；含有無法得知的變數時回傳 null。 */
function resolveTarget(raw, cwd) {
  let p = raw
    .replace(/^~(?=$|[\\/])/, os.homedir())
    .replace(/\$\{?env:(\w+)\}?|\$\{(\w+)\}|\$(\w+)|%(\w+)%/gi, (all, a, b, c, d) => process.env[a ?? b ?? c ?? d] ?? all);
  if (/[$%]/.test(p)) return null;
  p = p.replace(/\\/g, '/').replace(/(^|\/)\*(\.\*)?$/, '$1'); // dir/* 等於清空 dir
  if (process.platform === 'win32') {
    p = p.replace(/^\/tmp(?=$|\/)/, os.tmpdir()).replace(/^\/([a-z])(?=$|\/)/i, '$1:/');
  }
  return norm(path.resolve(cwd, p || '.'));
}

function repoTop(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    if (d === path.dirname(d)) return null;
  }
}

function checkDelete(targets, ctx) {
  for (const raw of targets) {
    const target = resolveTarget(raw, ctx.cwd);
    if (target === null) continue;
    const inTemp = ctx.temps.some((t) => isInside(target, t));
    if (inTemp) continue;
    if (/\/\.git(\/|$)/i.test(target)) return `不刪除 ${raw}：.git 裡是版本紀錄，刪了無法復原。`;
    if (!ctx.roots.some((r) => isInside(target, r))) {
      return `不遞迴刪除 ${raw}：這是專案根目錄或專案以外的位置。需要刪除時請使用者自己執行。`;
    }
  }
}

function check(text, ctx, depth = 0) {
  if (depth > MAX_DEPTH) return;
  const scripts = [];
  const commands = split(stripHeredocs(text, ctx.isPwsh, scripts), ctx.isPwsh, scripts, ctx.esc ?? (ctx.isPwsh ? '`' : '\\'));
  const local = { ...ctx };
  for (const words of commands) {
    const [cmd, ...args] = unwrap(words);
    const name = baseName(cmd);
    let reason;
    if (name === 'git') reason = checkGit(args);
    else if (name === 'cd' || name === 'set-location' || name === 'pushd') {
      const dir = args.find((a) => !a.startsWith('-') && a.toLowerCase() !== '/d');
      const to = dir && resolveTarget(dir, local.cwd);
      if (to) local.cwd = to;
    } else if (name === 'eval') reason = check(args.join(' '), local, depth + 1);
    else if (SHELLS.has(name)) {
      const at = args.findIndex((a) => /^(-[a-z]*c|-command|\/c|\/k)$/i.test(a));
      if (at >= 0) {
        const inner = args.slice(at + 1);
        const isPosix = !['pwsh', 'powershell', 'cmd'].includes(name);
        reason = check(isPosix ? inner[0] ?? '' : inner.join(' '), { ...local, isPwsh: !isPosix && name !== 'cmd', esc: name === 'cmd' ? '^' : undefined }, depth + 1);
      }
    } else reason = checkDelete(recursiveDeleteTargets(name, args, ctx.isPwsh), local);
    if (reason) return reason;
  }
  for (const s of scripts) {
    const reason = check(s, local, depth + 1);
    if (reason) return reason;
  }
}

// --- 對外 ---

/** 依 hook 輸入判斷；要擋就回傳理由，放行回傳 undefined。 */
export function decide(input, projectDir) {
  const command = input.tool_input?.command;
  if (typeof command !== 'string' || !command) return undefined;
  const cwd = input.cwd || process.cwd();
  const roots = [projectDir || cwd, repoTop(cwd)].filter(Boolean).map(norm);
  const temps = [os.tmpdir(), ...(process.platform === 'win32' ? [] : ['/tmp'])]
    .flatMap((t) => { try { return [norm(t), norm(fs.realpathSync.native(t))]; } catch { return [norm(t)]; } });
  return check(command, { cwd, roots, temps, isPwsh: input.tool_name === 'PowerShell' });
}

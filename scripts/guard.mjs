// 由 guard.sh 呼叫，規則在 guard-rules.mjs。
// 自己出錯時放行並印出錯誤（exit 1 不會擋住工具），不讓壞掉的護欄卡住工作。

import fs from 'node:fs';
import { decide } from './guard-rules.mjs';

const reason = decide(JSON.parse(fs.readFileSync(0, 'utf8')), process.env.CLAUDE_PROJECT_DIR);
if (reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `shan-deliver 護欄：${reason}`,
    },
  }));
}

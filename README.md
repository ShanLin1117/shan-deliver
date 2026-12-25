# shan-deliver

給 Claude Code 用的開發流程 plugin：你和 AI 先定好一頁目標，AI 自行完成，再由沒參與實作的驗收者實際執行、逐條附證據。push 一律由你決定。

> 狀態：第一版（0.1.0），實測中。目前只支援 Claude Code，一次處理一個 session 做得完的功能。

## 流程

| 步驟 | AI | 你 |
|---|---|---|
| 1. 定目標 | 查專案、確認環境與現況、檢查 spec 的矛盾，寫出 `goal.md` | 回答只有你知道的事，**核可** |
| 2. 實作 | 自行拆解、寫程式、測試、本機 commit | 不用在場 |
| 3. 獨立驗收 | 全新的 `shan-verifier` 實際執行，沒過就退回，最多 2 次 | 不用在場 |
| 4. 交付 | 說明成果、證據、沒驗證到的部分，以及怎麼自己試 | 看結果，**push** |

小修改不需要這套流程，直接請 Claude 做就好。

## 需求

- Claude Code
- Git；Windows 需要 Git Bash（hook 用 `bash` 執行）
- Node.js 18 以上（護欄使用）

## 安裝

在 Claude Code 裡執行，把路徑換成你 clone 下來的位置：

```text
/plugin marketplace add D:\path\to\shan-deliver
/plugin install shan-deliver@shan-deliver
```

只想在一次 session 試用，用 PowerShell 執行：

```powershell
claude --plugin-dir D:\path\to\shan-deliver
```

### 授權 AI 在核可後自行動手

如果你的 `CLAUDE.md` 要求「改檔前先確認」或「有多種做法時讓我選」，AI 會在你離開後停下來等。請把這段加進同一份 `CLAUDE.md`：

```markdown
使用 shan-deliver 且 `goal.md` 已由我核可時，範圍內的修改、測試、驗收與本機 commit 都視為已同意，做法由 AI 決定。安裝系統工具、改變目標與 push 仍須詢問。
```

要讓 AI 無人看管地執行，權限模式也要設成不會每個指令都詢問的模式。

## 使用

從想法開始：

```text
/shan-deliver:shan-deliver 會員可以取消自己還沒出貨的訂單，並回補庫存
```

從現成的 spec 開始：

```text
/shan-deliver:shan-deliver docs/specs/coupon/spec.md
```

每次工作一份 `goal.md`，放在該功能的 spec 資料夾。它只對應「這次要完成的事」，做完就不再更新；系統現在的行為以程式和測試為準。

專案共用的規則寫在專案的 `CLAUDE.md`，個人設定寫在 `~/.claude/CLAUDE.md` 或 `CLAUDE.local.md`。這個 plugin 沒有自己的設定檔。

## 護欄

啟用 plugin 後，**每個 session** 都會擋下這些指令，不限於使用本流程的時候：

- `git push`
- 跳過 commit 檢查：`--no-verify`、`-n`、`core.hooksPath`
- `git reset --hard`、`git clean -f`
- 遞迴刪除 `.git`、專案根目錄，或專案以外的位置（系統暫存目錄除外）

它防的是失手，不是刻意繞過：藏在腳本檔、變數或 git alias 裡的指令看不出來。護欄自己出錯時會放行並印出錯誤。

## 專案結構

```text
.claude-plugin/          plugin 與 marketplace 資訊
skills/shan-deliver/     主流程與 goal.md 格式
agents/shan-verifier.md  獨立驗收者
hooks/、scripts/         護欄
tests/                   護欄測試
docs/decisions.md        每條規則的依據，以及刻意不加的規則
```

## 開發

```powershell
node --test tests/guard-test.mjs
claude plugin validate .
```

新增規則前，先看 [docs/decisions.md](docs/decisions.md)：沒有失敗案例的規則先不加。

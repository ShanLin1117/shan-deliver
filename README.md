# shan-deliver

讓 AI 從頭到尾完成一個功能，而你只需要守住開頭和結尾的 Claude Code plugin。

你和 AI 先定好一頁目標，核可後就可以離開。AI 自行實作，再由另一個**沒參與實作的 AI** 實際執行、逐條附證據驗收。最後由你決定要不要 push。

## 為什麼需要它

- **AI 會說「完成了」，但其實沒有。** 寫程式的 AI 容易替自己的成果找理由，也可能寫出永遠會過的測試。這裡由獨立的驗收者啟動服務、實際操作，並確認測試真的會失敗。
- **目標沒講清楚，AI 只能猜。** 開工前先寫下「怎樣算做對」，核可後就不能偷改。
- **每一步都要你點頭，等於沒有省到時間。** 核可之後，只有真的需要你決定時才會停下來。

## 運作方式

| 步驟 | AI 做什麼 | 你做什麼 |
|---|---|---|
| 1. 定目標 | 查專案、確認現況、找出 spec 的矛盾，寫出 `goal.md` | 回答問題，**核可** |
| 2. 實作 | 自行拆解、寫程式、測試、在本機 commit | — |
| 3. 獨立驗收 | 全新的驗收者逐條驗證，沒過就退回修正，最多退回 2 次 | — |
| 4. 交付 | 說明成果、證據、沒驗證到的部分，以及怎麼自己試 | 看結果，**push** |

## 安裝

需要 Claude Code、Git 和 Node.js 18 以上。Windows 另外需要 Git Bash，安裝 Git for Windows 時會一起裝好。

在 Claude Code 裡執行：

```text
/plugin marketplace add ShanLin1117/shan-deliver
/plugin install shan-deliver@shan-deliver
```

### 讓 AI 在你離開後能繼續做

1. 把權限模式設成不會每個指令都詢問的模式。
2. 如果你的 `CLAUDE.md` 要求「改檔前先確認」或「有多種做法時讓我選」，在同一份檔案加上這段，否則 AI 會停下來等你：

```markdown
使用 shan-deliver 且 `goal.md` 已由我核可時，範圍內的修改、測試、驗收與本機 commit 都視為已同意，做法由 AI 決定。安裝系統工具、改變目標與 push 仍須詢問。
```

## 使用

**從想法開始**：直接描述你要的功能。

```text
/shan-deliver:shan-deliver 會員可以取消自己還沒出貨的訂單，並回補庫存
```

**從現成的 spec 開始**：給檔案路徑。AI 會先拿 spec 對照現有程式，列出矛盾和沒有依據的地方。

```text
/shan-deliver:shan-deliver docs/specs/coupon/spec.md
```

**從已核可的 `goal.md` 開始**：只給檔案路徑，就代表你核可它目前的內容。AI 確認現況相符後直接實作，不會再請你核可一次；做到一半中斷時，也用同一個指令接續。

```text
/shan-deliver:shan-deliver docs/specs/coupon/goal.md
```

從想法或 spec 開始時，AI 會先給你一份 `goal.md`。以取消訂單為例，完成條件大概是這樣：

| # | 條件 | 證明方式 | 現況 |
|---|---|---|---|
| 1 | 會員取消未出貨的訂單後，狀態變成已取消，庫存加回來 | 從 API 取消，再查訂單與庫存 | 未達成：沒有這個功能 |
| 2 | 取消別人的訂單會被拒絕，訂單與庫存都不變 | 用另一位會員操作，檢查錯誤代碼與資料 | 未達成 |
| 3 | 既有功能不受影響 | 完整驗證：原有的 33 個測試都要執行並通過 | 33 個全過 |

核可前，請把重點放在**證明方式**：如果照著做一遍，你會不會相信它真的完成了？

### 適合與不適合

| 情況 | 建議 |
|---|---|
| 一次能做完的功能或修正 | 適合 |
| 一兩句話就能說清楚的小修改 | 直接請 Claude 做，不需要這套流程 |
| 要做好幾天的大項目 | 先拆成能各自交付的功能，再一個一個做 |
| 審查別人的分支、commit 或 PR | 用 Claude Code 內建的 `/code-review` |

## 檔案放哪裡

| 內容 | 位置 |
|---|---|
| 這次工作的目標 | 專案原有的 spec 目錄，沒有就放 `docs/specs/<功能>/goal.md` |
| 整個專案的規則：技術棧、測試指令、慣例 | 專案的 `CLAUDE.md` |
| 個人偏好 | `~/.claude/CLAUDE.md` 或專案的 `CLAUDE.local.md` |

每次工作一份 `goal.md`，完成後就不再更新。這個 plugin 沒有自己的設定檔。

## 護欄

啟用後會擋下這些指令。**對每個 session 都有效**，不限於使用本流程的時候：

- `git push`、`gh repo create --push`：請在自己的終端機執行
- 跳過 commit 檢查：`--no-verify`、`-n`、`core.hooksPath`
- `git reset --hard`、`git clean -f`、`git stash clear`
- 一次丟棄整個工作區的修改，例如 `git restore .`、`git checkout .`、`git checkout -f`。指名檔案的還原，以及系統暫存目錄裡的副本不擋
- 遞迴刪除 `.git`、專案根目錄或專案以外的位置，系統暫存目錄除外。包含 `find … -delete` 與 `Get-ChildItem … | Remove-Item -Recurse`

護欄防的是失手，不是刻意繞過：藏在腳本檔、變數或 git alias 裡的指令擋不到，`sudo -u root git push` 這類少見寫法也不保證。

## 常見問題

**為什麼 AI 做到一半停下來？**
它遇到需要改變目標、無法復原的操作，或只有你知道的資訊。回答它列出的問題就會繼續。

**驗收退回 2 次還是沒過怎麼辦？**
AI 會停下來，把剩下的問題和它的看法交給你，由你決定修改目標、換做法或接受現況。

**「無法驗證」是什麼意思？**
驗收者沒辦法實際執行，例如需要外部系統的帳號。它不算通過，交付時會告訴你怎麼自己確認。

**可以用在其他 AI 工具嗎？**
目前只支援 Claude Code。

## 參與開發

```powershell
node --test tests/guard-test.mjs
claude plugin validate .
```

想知道某條規則為什麼存在，或為什麼刻意不加某個功能，請看[決策紀錄](docs/decisions.md)。

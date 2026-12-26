#!/usr/bin/env bash
# 預先過濾：node 在 Windows 上啟動一次約 0.4 秒，而 hook 每個指令都跑。
# 沒有出現護欄在意的字眼就直接放行；寧可多啟動 node，不能漏掉。規則在 guard-rules.mjs。
IFS= read -r -d '' INPUT || true
shopt -s nocasematch
MAYBE='push|commit|reset|clean|restore|checkout|switch|stash +clear|-delete|(^|[^a-z]|\\[nrt])(rm|rmdir|rd|ri|del|erase|remove-item)([^a-z]|$)'
[[ "$INPUT" =~ $MAYBE ]] || exit 0
printf '%s' "$INPUT" | node "${BASH_SOURCE[0]%/*}/guard.mjs"

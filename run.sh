#!/bin/sh
# 薄 wrapper —— 真正启动逻辑在 scripts/run.sh
# 部署平台从 dist/run.sh 直接启动，不走这里
exec sh scripts/run.sh

#!/bin/sh
set -eu

# 启动 HTTP 服务，部署平台从 dist/run.sh 调用
# 监听 PORT（默认 8000），绑定 0.0.0.0

exec node server.js

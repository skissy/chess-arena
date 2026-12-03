#!/bin/sh
set -eu

# 构建 FunctionWeb 运行时产物到 dist/
# 被根目录 build.sh 以 exec 方式调用，部署 CLI 从根目录 build.sh 入口进来

mkdir -p dist

# 运行时核心文件
cp server.js gomoku.js flychess.js banqi.js stats.js room-common.js rules-xiangqi.js ai-chess.js ai-gomoku.js dist/
# 前端静态资源
cp -R public dist/
# Node 运行时元信息
cp package.json dist/
# 启动脚本（从 scripts/ 拷，dist/ 内直接用 node server.js）
cp scripts/run.sh dist/run.sh

chmod 755 dist/run.sh

#!/bin/sh
set -eu

mkdir -p dist
cp -R server.js gomoku.js room-common.js rules-xiangqi.js ai-chess.js ai-gomoku.js public package.json run.sh dist/
chmod 755 dist/run.sh

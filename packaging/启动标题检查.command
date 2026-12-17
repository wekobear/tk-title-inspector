#!/bin/bash
cd "$(dirname "$0")" || exit 1
case "$(uname -m)" in
  arm64) node_bin="./runtime/darwin-arm64/node" ;;
  x86_64) node_bin="./runtime/darwin-x64/node" ;;
  *) echo '不支持这台 Mac 的处理器架构。'; read -r -p '按回车关闭窗口。'; exit 1 ;;
esac
if [ ! -x "$node_bin" ]; then
  echo '启动文件缺失或不可执行，请重新解压完整试用包。'
  read -r -p '按回车关闭窗口。'
  exit 1
fi
"$node_bin" ./server/server.mjs "$@"
status=$?
if [ "$status" -ne 0 ]; then read -r -p '启动失败，按回车关闭窗口。'; fi
exit "$status"

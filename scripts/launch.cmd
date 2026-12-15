@echo off
setlocal
chcp 65001 >nul
title OurWorld
pushd "%~dp0.." || exit /b 1
where node.exe >nul 2>&1
if errorlevel 1 (
  echo 请先安装 Node.js 24，再双击此入口。
  goto failed
)
if not exist "node_modules\vite\package.json" (
  call npm.cmd ci
  if errorlevel 1 goto failed
)
node "scripts\enter-town.mjs" %*
if errorlevel 1 goto failed
popd
exit /b 0
:failed
pause
popd
exit /b 1

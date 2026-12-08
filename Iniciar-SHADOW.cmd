@echo off
cd /d "%~dp0"
setlocal
set "NODE_BIN=node"
where node >nul 2>nul
if errorlevel 1 set "NODE_BIN=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
"%NODE_BIN%" -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" 2>nul
if errorlevel 1 (
 echo Instale o Node.js 24 LTS em https://nodejs.org/ e abra este arquivo novamente.
 pause
 exit /b 1
)
start "" /b powershell -NoProfile -Command "Start-Sleep 2; Start-Process http://localhost:3780"
"%NODE_BIN%" --env-file-if-exists=.env serve.mjs
pause


@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  set "CAD_NODE="B:\coding-projects\Cad Simplified\cad-simplified\node.exe""
) else (
  set "CAD_NODE=node.exe"
)
"%CAD_NODE%" "node_modules\vite\bin\vite.js" --host 127.0.0.1 --open
if errorlevel 1 pause

@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
set "MOYU_NODE="
rem Fast path for normal installations. Only query AppX when PATH has no compatible Node.
for %%N in (node.exe) do set "MOYU_NODE=%%~$PATH:N"
if defined MOYU_NODE (
  "%MOYU_NODE%" -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 && process.platform === 'win32' && process.arch === 'x64' ? 0 : 1)" >nul 2>nul
  if not errorlevel 1 goto run_moyu
  set "MOYU_NODE="
)
for /f "usebackq delims=" %%N in (`powershell.exe -NoLogo -NoProfile -NonInteractive -Command "[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false); $n=Get-Command node.exe -ErrorAction SilentlyContinue; if($n){$n.Source}; if($env:LOCALAPPDATA){Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe'}; if($env:ProgramFiles){Join-Path $env:ProgramFiles 'nodejs\node.exe'}; foreach($p in @(Get-AppxPackage -Name OpenAI.Codex -ErrorAction SilentlyContinue)){Join-Path $p.InstallLocation 'app\resources\cua_node\bin\node.exe'}; foreach($p in @(Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' -ErrorAction SilentlyContinue)){Join-Path $p.InstallLocation 'dependencies\node\bin\node.exe'}"`) do (
  if not defined MOYU_NODE if exist "%%N" (
    "%%N" -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 && process.platform === 'win32' && process.arch === 'x64' ? 0 : 1)" >nul 2>nul
    if not errorlevel 1 set "MOYU_NODE=%%N"
  )
)
if not defined MOYU_NODE (
  echo 未找到 Node.js 22+，也未找到 Codex 自带的兼容 Node。
  echo 请先安装 Node.js 22 或更新版本，再双击此文件。详见 README.md。
  echo 本程序不会自动下载组件、修改执行策略或请求管理员权限。
  pause
  exit /b 1
)
:run_moyu
"%MOYU_NODE%" "%~dp0..\bin\portable.mjs" %*
set "MOYU_RESULT=%ERRORLEVEL%"
if /i "%~1"=="control" if "%MOYU_RESULT%"=="0" exit /b 0
echo.
pause
exit /b %MOYU_RESULT%

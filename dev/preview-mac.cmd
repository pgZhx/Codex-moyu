@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0.."
set "MOYU_FACE="
set "MOYU_DARK="
if exist "fonts\AnthropicSerif.ttf" set "MOYU_FACE=--with-anthropic"
if /i "%~1"=="--dark" set "MOYU_DARK=--dark"
node dev\verify-mac-ui.mjs --preview %MOYU_FACE% %MOYU_DARK%
if errorlevel 1 (
  echo.
  echo 预览未启动，请查看 dev\README.md 中的准备步骤。
  pause
  exit /b 1
)

@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set "TK_ARCH=%PROCESSOR_ARCHITECTURE%"
if defined PROCESSOR_ARCHITEW6432 set "TK_ARCH=%PROCESSOR_ARCHITEW6432%"
if /i "%TK_ARCH%"=="ARM64" (
  set "TK_NODE=%~dp0runtime\win-arm64\node.exe"
) else if /i "%TK_ARCH%"=="AMD64" (
  set "TK_NODE=%~dp0runtime\win-x64\node.exe"
) else (
  echo Unsupported processor architecture: %TK_ARCH%
  pause
  exit /b 1
)
if not exist "%TK_NODE%" (
  echo Missing runtime. Please extract the complete ZIP again.
  pause
  exit /b 1
)
"%TK_NODE%" "%~dp0server\server.mjs" %*
set "TK_STATUS=%ERRORLEVEL%"
if not "%TK_STATUS%"=="0" pause
exit /b %TK_STATUS%

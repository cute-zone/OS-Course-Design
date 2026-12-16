@echo off
rem Keep every line before "chcp 65001" ASCII-only. Save as UTF-8 without BOM, CRLF.
chcp 65001 >nul
rem 一键启动前后端并打开浏览器
title 调度台 - S2 处理机调度模拟与量化评价
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
  echo 未检测到 Node.js，请先安装 Node.js 22 及以上版本（推荐 24）。
  pause
  exit /b 1
)

node "%~dp0start.js" %*
if errorlevel 1 pause

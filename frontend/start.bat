@echo off
chcp 65001 >nul
title 璋冨害鍙?- S2 澶勭悊鏈鸿皟搴︽ā鎷熶笌閲忓寲璇勪环
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
  echo 鏈娴嬪埌 Node.js锛岃鍏堝畨瑁?Node.js 22 鍙婁互涓婄増鏈紙鎺ㄨ崘 24锛夈€?  pause
  exit /b 1
)

node "%~dp0start.js" %*
if errorlevel 1 pause

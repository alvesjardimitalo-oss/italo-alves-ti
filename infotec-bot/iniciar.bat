@echo off
chcp 65001 >nul
title Bot Italo InfoTec
cd /d "%~dp0"
if not exist logs mkdir logs
:loop
if /i "%~1"=="oculto" (
  node src/index.js >> logs\bot.log 2>&1
) else (
  node src/index.js
)
echo [%date% %time%] Bot parou. Reiniciando em 5 segundos... (feche a janela para parar)
timeout /t 5 /nobreak >nul
goto loop

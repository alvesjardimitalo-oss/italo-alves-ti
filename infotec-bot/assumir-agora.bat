@echo off
chcp 65001 >nul
title Bot Italo InfoTec - ASSUMINDO DO OUTRO PC
cd /d "%~dp0"
echo ==============================================================
echo  Este PC vai TIRAR o bot do outro PC e ficar com ele.
echo  Antes, feche a janela normal do bot deste PC, se estiver aberta.
echo  Para voltar ao normal: feche esta janela e abra o iniciar.bat
echo ==============================================================
:loop
node src/index.js --assumir
echo Bot parou. Reiniciando em 5 segundos...
timeout /t 5 /nobreak >nul
goto loop

@echo off
chcp 65001 >nul
title Instalar Bot Italo InfoTec
cd /d "%~dp0"
where node >nul 2>nul || (echo [ERRO] Instale o Node.js LTS em https://nodejs.org e rode de novo. & pause & exit /b 1)
echo Instalando dependencias...
call npm install --omit=dev
if not exist ".env" (copy .env.example .env >nul & echo [OK] Arquivo .env criado - abra e preencha.)
if not exist "firebase-chave.json" echo [ATENCAO] Coloque o arquivo firebase-chave.json nesta pasta.
echo.
echo Pronto! Depois de preencher o .env, rode iniciar.bat
pause

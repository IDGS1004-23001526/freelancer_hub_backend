@echo off
REM Menu de pruebas automaticas de FreelancerHub (Windows). Doble clic para abrirlo.
cd /d "%~dp0"
chcp 65001 >nul
call npm run pruebas
pause

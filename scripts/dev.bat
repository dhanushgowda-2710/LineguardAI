@echo off
setlocal
set ROOT_DIR=%~dp0..

start "LienGuard Backend" cmd /k "cd /d %ROOT_DIR%\backend && .venv\Scripts\activate && uvicorn app.main:app --reload --port 8000"
start "LienGuard Frontend" cmd /k "cd /d %ROOT_DIR%\frontend && npm run dev"

@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 (
  echo Python Launcher bulunamadi. Python 3.11 veya ustunu kurun.
  pause
  exit /b 1
)
if not exist ".venv\Scripts\python.exe" (
  py -3 -m venv .venv
  if errorlevel 1 goto failed
)
call ".venv\Scripts\activate.bat"
python -m pip install --upgrade pip
if errorlevel 1 goto failed
pip install -r requirements.txt
if errorlevel 1 goto failed
python -m playwright install chromium
if errorlevel 1 goto failed
python mina_continuity.py
if errorlevel 1 goto failed
exit /b 0
:failed
echo.
echo Kurulum veya calistirma hatasi. Hata mesajini kontrol edin.
pause
exit /b 1

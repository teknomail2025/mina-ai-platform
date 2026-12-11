@echo off
setlocal
cd /d "%~dp0"

where py >nul 2>nul
if errorlevel 1 (
  echo Python Launcher bulunamadi.
  goto missing_python
)

py -3.12 --version >nul 2>nul
if errorlevel 1 goto missing_python

if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" -c "import sys; raise SystemExit(0 if sys.version_info[:2] == (3,12) else 1)"
  if errorlevel 1 (
    echo Eski Python sanal ortami siliniyor...
    rmdir /s /q .venv
  )
)

if not exist ".venv\Scripts\python.exe" (
  py -3.12 -m venv .venv
  if errorlevel 1 goto failed
)

call ".venv\Scripts\activate.bat"
python -m pip install --upgrade pip
if errorlevel 1 goto failed
python -m pip install -r requirements.txt
if errorlevel 1 goto failed
python -m playwright install chromium
if errorlevel 1 goto failed
python mina_continuity.py
if errorlevel 1 goto failed
exit /b 0

:missing_python
echo.
echo Mina Continuity icin Python 3.12 (64-bit) gerekli.
echo Python 3.15 kullanmayin. Python 3.12 indirme: https://www.python.org/downloads/release/python-31210/
echo Kurulumda "Add python.exe to PATH" secenegini acin.
pause
exit /b 1

:failed
echo.
echo Kurulum veya calistirma hatasi. Hata mesajini kontrol edin.
pause
exit /b 1

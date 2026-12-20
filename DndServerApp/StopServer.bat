@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo Stopping DndServerApp...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='SilentlyContinue'; $port=5080; $listeners=@(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue); if($listeners.Count -eq 0){ Write-Host 'Server is already stopped (port 5080 is free).' -ForegroundColor Green; exit 0 }; $pids=@($listeners | Select-Object -ExpandProperty OwningProcess -Unique); foreach($procId in $pids){ $proc=Get-Process -Id $procId -ErrorAction SilentlyContinue; if($proc){ Write-Host ('Stopping ' + $proc.ProcessName + ' (PID ' + $procId + ')...'); Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue } }; Start-Sleep -Milliseconds 800; $left=@(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue); if($left.Count -eq 0){ Write-Host 'Done: server stopped, port 5080 is free.' -ForegroundColor Green; exit 0 } else { Write-Host 'Could not free port 5080. Try again or close the server window.' -ForegroundColor Red; exit 1 }"

set "RESULT=%ERRORLEVEL%"
if not "%RESULT%"=="0" (
  echo.
  echo Failed to stop the server. Exit code: %RESULT%
)
echo.
if /i not "%~1"=="/quiet" pause
exit /b %RESULT%

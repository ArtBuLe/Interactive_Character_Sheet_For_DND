@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Starting DndServerApp...
echo Site: http://localhost:5080/
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 120;$i++){try{Invoke-WebRequest 'http://localhost:5080/api/health' -TimeoutSec 1 -UseBasicParsing | Out-Null; Start-Process 'http://localhost:5080/'; break}catch{Start-Sleep -Milliseconds 500}}"
dotnet run --project DndServerApp.csproj
pause

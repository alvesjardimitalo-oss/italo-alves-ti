@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\bot-italoinfotec.vbs"
> "%VBS%" echo Set s = CreateObject("WScript.Shell")
>> "%VBS%" echo s.CurrentDirectory = "%~dp0"
>> "%VBS%" echo s.Run "cmd /c ""%~dp0iniciar.bat"" oculto", 0, False
echo [OK] O bot vai iniciar sozinho (escondido) sempre que este PC ligar.
echo Logs em: %~dp0logs\bot.log
echo Para desfazer, rode remover-inicializacao.bat
pause

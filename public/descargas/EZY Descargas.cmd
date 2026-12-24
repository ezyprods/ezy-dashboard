@echo off
setlocal
title EZY Descargas
rem Prepara este ordenador para que el descargador de EZY baje las canciones en segundos.
rem Todo queda en una carpeta tuya, sin permisos de administrador. Se quita desde
rem "Aplicaciones instaladas" de Windows. Que hace: public/descargas/ayudante.mjs
set "DIR=%LOCALAPPDATA%\EZY Descargas"
set "WEB=https://ezyprods-dashboard.vercel.app"
if defined EZY_WEB set "WEB=%EZY_WEB%"
set "NODE=node-v24.24.0-win-x64"
set "SUMA=97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc"
set "SYS=%SystemRoot%\System32"

echo.
echo   EZY Descargas
echo   Preparando este ordenador. Solo hace falta una vez.
echo   Puedes volver a la web: las canciones empiezan solas.
echo.

if not exist "%DIR%" mkdir "%DIR%"
cd /d "%DIR%" || goto fallo
if exist node.exe goto ayudante
"%SYS%\curl.exe" -fL# --retry 5 --retry-delay 2 -o node.zip "https://nodejs.org/dist/v24.24.0/%NODE%.zip" || goto fallo
"%SYS%\certutil.exe" -hashfile node.zip SHA256 | "%SYS%\findstr.exe" /i "%SUMA%" >nul || goto fallo
"%SYS%\tar.exe" -xf node.zip --strip-components=1 "%NODE%/node.exe" || goto fallo
del node.zip

:ayudante
"%SYS%\curl.exe" -fsSL --retry 5 --retry-delay 2 -o ayudante.nuevo.mjs "%WEB%/descargas/ayudante.mjs" || goto fallo
move /y ayudante.nuevo.mjs ayudante.mjs >nul || goto fallo
"%DIR%\node.exe" ayudante.mjs --instalar || goto fallo
exit /b 0

:fallo
del node.zip 2>nul
echo.
echo   No se ha podido preparar. Comprueba internet y abre este archivo otra vez.
echo.
pause
exit /b 1

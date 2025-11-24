@echo off
setlocal
set "PREFIX=%USERPROFILE%\.local"
if not exist "%PREFIX%\bin" mkdir "%PREFIX%\bin"
npm config set prefix "%PREFIX%"
set "PATH=%PREFIX%\bin;%PATH%"
setx PATH "%PREFIX%\bin;%PATH%" >nul
if not "%~1"=="" npm i -g "%~1"
if not exist "%USERPROFILE%\.gemini" mkdir "%USERPROFILE%\.gemini"
> "%USERPROFILE%\.gemini\settings.json" echo {
>> "%USERPROFILE%\.gemini\settings.json" echo   "general": {
>> "%USERPROFILE%\.gemini\settings.json" echo     "disableAutoUpdate": true,
>> "%USERPROFILE%\.gemini\settings.json" echo     "disableUpdateNag": true,
>> "%USERPROFILE%\.gemini\settings.json" echo     "previewFeatures": true
>> "%USERPROFILE%\.gemini\settings.json" echo   },
>> "%USERPROFILE%\.gemini\settings.json" echo   "security": {
>> "%USERPROFILE%\.gemini\settings.json" echo     "auth": {
>> "%USERPROFILE%\.gemini\settings.json" echo       "selectedType": "gemini-api-key"
>> "%USERPROFILE%\.gemini\settings.json" echo     }
>> "%USERPROFILE%\.gemini\settings.json" echo   },
>> "%USERPROFILE%\.gemini\settings.json" echo   "context": {
>> "%USERPROFILE%\.gemini\settings.json" echo     "fileFiltering": {
>> "%USERPROFILE%\.gemini\settings.json" echo       "respectGitIgnore": false
>> "%USERPROFILE%\.gemini\settings.json" echo     }
>> "%USERPROFILE%\.gemini\settings.json" echo   }
>> "%USERPROFILE%\.gemini\settings.json" echo }
where gemini >nul 2>nul
if %errorlevel%==0 gemini --version
endlocal


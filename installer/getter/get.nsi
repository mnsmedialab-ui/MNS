Unicode true
!include "MUI2.nsh"
Name "Get Lumora Studio"
OutFile "..\..\installer-download\Get-Lumora-Studio.exe"
RequestExecutionLevel user
ShowInstDetails show
BrandingText "Lumora Studio"
!define MUI_ICON "..\..\build\icon.ico"
!define MUI_WELCOMEPAGE_TITLE "Get Lumora Studio"
!define MUI_WELCOMEPAGE_TEXT "This downloads the Lumora Studio installer (145 MB) and then opens it.$\r$\n$\r$\nClick Next to start. It can take a few minutes on a slow connection."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
Section "Get"
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "get.ps1"
  DetailPrint "Downloading Lumora Studio. Please wait..."
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\get.ps1"'
  Pop $0
  StrCmp $0 "0" ok
    MessageBox MB_ICONSTOP "The download did not finish. Check your internet connection and run Get Lumora Studio again."
    Abort
  ok:
  DetailPrint "Opening the installer..."
  Exec '"$TEMP\LumoraSetup\Lumora-Studio-Setup-2.0.0.exe"'
SectionEnd

; Inno Setup script for QuarScope RE (separate product identity from QuarScope Harness)
; Build with: .\packaging\build-re.ps1
; Version strings are checked by scripts/check-version-consistency.js (CI).
[Setup]
AppId={{B7E4C2D1-9A3F-4E6B-8C52-7D9F1E2A5C10}}
AppName=QuarScope RE
AppVersion=0.1.0-beta.1
AppPublisher=QuarScope
AppPublisherURL=https://quarscope.com/
VersionInfoVersion=0.1.0.1
VersionInfoProductVersion=0.1.0.1
VersionInfoTextVersion=0.1.0-beta.1
VersionInfoProductName=QuarScope RE
VersionInfoDescription=QuarScope RE Setup
VersionInfoCompany=QuarScope
VersionInfoCopyright=Copyright (C) QuarScope contributors. MIT License.
DefaultDirName={localappdata}\QuarScopeRE
DefaultGroupName=QuarScope RE
PrivilegesRequired=lowest
UsePreviousAppDir=no
DisableDirPage=yes
OutputDir=..\..\..\dist
OutputBaseFilename=QuarScope-RE-0.1.0-beta.1-Setup
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\public\quarscope.ico
WizardStyle=modern

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "..\..\..\src\*"; DestDir: "{app}\src"; Flags: recursesubdirs ignoreversion
Source: "..\..\..\public\*"; DestDir: "{app}\public"; Flags: recursesubdirs ignoreversion
Source: "..\..\..\bin\*"; DestDir: "{app}\bin"; Flags: recursesubdirs ignoreversion
Source: "..\..\..\schemas\*"; DestDir: "{app}\schemas"; Flags: recursesubdirs ignoreversion
Source: "..\..\..\package.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\..\README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\..\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\..\THIRD_PARTY_NOTICES.md"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "quarscope-re.cmd"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\..\scripts\launch-app.ps1"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "..\..\..\scripts\stop-app.ps1"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "..\..\..\scripts\check-node.js"; DestDir: "{app}\scripts"; Flags: ignoreversion

[Icons]
Name: "{group}\QuarScope RE"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\scripts\launch-app.ps1"" -Port 3010 -DataDirName QuarScopeRE -Page re.html"; WorkingDir: "{app}"; IconFilename: "{app}\public\quarscope.ico"; Flags: runminimized
Name: "{autodesktop}\QuarScope RE"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\scripts\launch-app.ps1"" -Port 3010 -DataDirName QuarScopeRE -Page re.html"; WorkingDir: "{app}"; IconFilename: "{app}\public\quarscope.ico"; Flags: runminimized
Name: "{group}\QuarScope RE (triage CLI)"; Filename: "{app}\quarscope-re.cmd"; WorkingDir: "{app}"

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\scripts\launch-app.ps1"" -Port 3010 -DataDirName QuarScopeRE -Page re.html"; WorkingDir: "{app}"; Description: "Launch QuarScope RE"; Flags: nowait postinstall skipifsilent runminimized

[UninstallDelete]
; Generated at first launch by the launcher, not installed by Setup.
Type: filesandordirs; Name: "{app}\node_modules"
Type: files; Name: "{app}\package-lock.json"
; Remove the app folder when no user data is left in it.
Type: dirifempty; Name: "{app}"
; {app}\data is preserved by default; the uninstaller asks whether to delete it.

[Code]
var
  DeleteUserData: Boolean;

function InitializeSetup(): Boolean;
var
  ResultCode: Integer;
begin
  Result := True;

  if not Exec(ExpandConstant('{cmd}'), '/c where node >nul 2>&1', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) or (ResultCode <> 0) then
  begin
    MsgBox(
      'QuarScope RE needs Node.js 22.13 or newer, but ''node'' was not found on PATH.' + #13#10 +
      '1. Download the LTS installer from https://nodejs.org' + #13#10 +
      '2. Install it and reopen this installer (a terminal restart is required).' + #13#10 +
      '3. Verify with: node -v',
      mbError, MB_OK);
    Result := False;
    Exit;
  end;

  if not Exec(ExpandConstant('{cmd}'),
       '/c node -e "const v=process.versions.node.split(''.'').map(Number);process.exit(v[0]>22||(v[0]===22&&v[1]>=13)?0:1)"',
       '', SW_HIDE, ewWaitUntilTerminated, ResultCode) or (ResultCode <> 0) then
  begin
    MsgBox(
      'QuarScope RE needs Node.js 22.13 or newer.' + #13#10 +
      'The installed version is too old (or not runnable).' + #13#10 +
      'Upgrade from https://nodejs.org and rerun this installer.',
      mbError, MB_OK);
    Result := False;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  ResultCode: Integer;
begin
  if CurUninstallStep = usUninstall then
  begin
    if not UninstallSilent then
      DeleteUserData :=
        MsgBox('Also delete your QuarScope RE cases and data?' + #13#10#13#10 +
               'This removes cases, copied samples, evidence bundles, reports, and logs from:' + #13#10 +
               ExpandConstant('{localappdata}\QuarScopeRE\data') + #13#10#13#10 +
               'Choose No to keep them for a future reinstall.',
               mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES;

    Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
      '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\scripts\stop-app.ps1') + '" -Port 3010 -DataDirName QuarScopeRE',
      '', SW_HIDE, ewWaitUntilTerminated, ResultCode);

    if DeleteUserData then
      DelTree(ExpandConstant('{localappdata}\QuarScopeRE\data'), True, True, True);
  end;

  if (CurUninstallStep = usPostUninstall) then
    RemoveDir(ExpandConstant('{app}'));
end;





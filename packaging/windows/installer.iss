; Inno Setup script for QuarScope Harness
; Build with: .\packaging\build.ps1 -Installer
; Version strings are checked by scripts/check-version-consistency.js (CI).
[Setup]
AppId={{8F3D1B2A-6C4E-4B9A-9D21-AE615A010001}}
AppName=QuarScope Harness
AppVersion=1.1.0-beta.27
AppPublisher=QuarScope
AppPublisherURL=https://quarscope.com/
VersionInfoVersion=1.1.0.27
VersionInfoProductVersion=1.1.0.27
VersionInfoTextVersion=1.1.0-beta.27
VersionInfoProductName=QuarScope Harness
VersionInfoDescription=QuarScope Harness Setup
VersionInfoCompany=QuarScope
VersionInfoCopyright=Copyright (C) QuarScope contributors. MIT License.
DefaultDirName={localappdata}\QuarScopeHarness
DefaultGroupName=QuarScope Harness
PrivilegesRequired=lowest
UsePreviousAppDir=no
DisableDirPage=yes
OutputDir=..\..\dist
OutputBaseFilename=QuarScope-Harness-1.1.0-beta.27-Setup
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\quarscope-harness.cmd
WizardStyle=modern

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "..\..\src\*"; DestDir: "{app}\src"; Flags: recursesubdirs ignoreversion
Source: "..\..\public\*"; DestDir: "{app}\public"; Flags: recursesubdirs ignoreversion
Source: "..\..\bin\*"; DestDir: "{app}\bin"; Flags: recursesubdirs ignoreversion skipifsourcedoesntexist
Source: "..\..\package.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\ROADMAP.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\HARNESS_DOCS.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\CHANGELOG.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\llms.txt"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "quarscope-harness.cmd"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\scripts\launch-app.ps1"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "..\..\scripts\stop-app.ps1"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "..\..\scripts\check-node.js"; DestDir: "{app}\scripts"; Flags: ignoreversion

[Icons]
Name: "{group}\QuarScope Harness (CLI)"; Filename: "{app}\quarscope-harness.cmd"; WorkingDir: "{app}"
Name: "{group}\QuarScope Harness"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\scripts\launch-app.ps1"""; WorkingDir: "{app}"; IconFilename: "{app}\public\quarscope.ico"; Flags: runminimized
Name: "{autodesktop}\QuarScope Harness"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\scripts\launch-app.ps1"""; WorkingDir: "{app}"; IconFilename: "{app}\public\quarscope.ico"; Flags: runminimized

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\scripts\launch-app.ps1"""; WorkingDir: "{app}"; Description: "Launch QuarScope Harness"; Flags: nowait postinstall skipifsilent runminimized

[UninstallDelete]
; Generated at first launch by the launcher, not installed by Setup.
; Removing them prevents an old dependency tree being reused after an upgrade.
Type: filesandordirs; Name: "{app}\node_modules"
Type: files; Name: "{app}\package-lock.json"
Type: files; Name: "{app}\.deps-ok"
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
      'QuarScope Harness needs Node.js 22.13 or newer, but ''node'' was not found on PATH.' + #13#10 +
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
      'QuarScope Harness needs Node.js 22.13 or newer.' + #13#10 +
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
        MsgBox('Also delete your QuarScope data?' + #13#10#13#10 +
               'This removes sessions, settings, schedules, and logs from:' + #13#10 +
               ExpandConstant('{localappdata}\QuarScopeHarness\data') + #13#10#13#10 +
               'Choose No to keep them for a future reinstall.',
               mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES;

    Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
      '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\scripts\stop-app.ps1') + '"',
      '', SW_HIDE, ewWaitUntilTerminated, ResultCode);

    if DeleteUserData then
      DelTree(ExpandConstant('{localappdata}\QuarScopeHarness\data'), True, True, True);
  end;

  if (CurUninstallStep = usPostUninstall) then
    RemoveDir(ExpandConstant('{app}'));
end;


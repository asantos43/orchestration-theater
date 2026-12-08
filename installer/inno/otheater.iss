; SPDX-License-Identifier: MPL-2.0
; The Windows installer of OTheater (Phase 12, P23; N412, N413): a setup.exe built with Inno Setup 7.
; It replaces the .msi of WiX (Phase 10, P4; Phase 10b, P5) and does what the .msi did, with the wizard
; the owner asked for (N413, 2026-12-02): only for me (the default, no administrator) or for all users
; (administrator), the install folder, the license (MPL-2.0, shown with no acceptance), the Start menu
; shortcuts, and the master password of the encrypted file, which creates the vault at install time.
; The files go in {autopf}\OTheater (%LOCALAPPDATA%\Programs or Program Files), the folder goes on the PATH
; of the user or of the machine, the choices of the install (N322: the vault, the service and its mode,
; the ACP adapters) run through `ot vault use|init`, `ot adapters install` and `ot service install` at the
; end, `ot service uninstall` runs before the files go, and the leftovers of an update are removed by
; name (N303). The data folder (%LOCALAPPDATA%\OTheater, one per user, in both modes) is never touched.
;
; The desktop app (Phase 13, P7; D3, N453, N457): the optional component "desktop" (checked by default;
; /COMPONENTS="" leaves it out) puts the app folder in {app}\desktop (the place the updater of P8 replaces),
; a Start menu shortcut, and the protocol otheater:// in Software\Classes (HKCU only for me, HKLM for all
; users), which opens the app. The uninstall removes all of it, and what the updater left in previous\desktop
; and staging\desktop. The app finds the ot.exe beside it ({app}\ot.exe, one folder above its own).
;
; The web interface (Phase 13, P7b; N463) is part of every setup: {app}\web, beside ot.exe, where the daemon
; looks for it and the updater of P8 swaps it (previous\web, staging\web). It is not a component: with no web
; the daemon would answer the browser with a notice. The uninstall removes it with what the updater left.
;
; build.ps1 compiles it with ISCC and the defines below (/D). Nothing here is downloaded or signed.

#ifndef Version
  #error Version (major.minor.build) is passed by build.ps1 (/DVersion=...)
#endif
#ifndef SemVer
  #error SemVer is passed by build.ps1 (/DSemVer=...)
#endif
#ifndef OtExe
  #error OtExe (the single executable of P1) is passed by build.ps1
#endif
#ifndef JobLauncher
  #error JobLauncher (ot-job-launcher.exe) is passed by build.ps1
#endif
#ifndef ServiceHost
  #error ServiceHost (ot-service-host.exe, the host of the real Windows service; P23c) is passed by build.ps1
#endif
#ifndef License
  #error License is passed by build.ps1
#endif
#ifndef Notices
  #error Notices is passed by build.ps1
#endif
; The build of the web interface as `otheater-release web` unpacks it (dist\sea\win32-x64\web: index.html, its
; assets and THIRD_PARTY_NOTICES-web.md). A setup with no web is a build error. [proposta]
#ifndef WebDir
  #error WebDir (the web interface, from `otheater-release web`) is passed by build.ps1
#endif
; The app folder of the desktop app (packages/desktop/out/OTheater-win32-x64, from the packager) and its
; notices (Electron and Chromium). Both come from build.ps1; without them the setup has no "desktop"
; component (build.ps1 -NoDesktop). [proposta]
#ifdef DesktopDir
  #ifndef DesktopNotices
    #error DesktopNotices is passed by build.ps1 together with DesktopDir
  #endif
#endif
; The size of the wizard, in percent of the default (Inno's WizardSizePercent). [accepted by the owner, N413, 2026-12-02]
#ifndef WizardSize
  #define WizardSize "120"
#endif
; How long (seconds) the setup and the uninstaller wait for the ot.exe, ot-job-launcher.exe and ot-service-host.exe of the
; install folder to end after `ot service stop|uninstall`, before ending them; 0 never ends them. [accepted by the owner, N413, 2026-12-02]
#ifndef StopWait
  #define StopWait "15"
#endif
; The look of the wizard: modern, light or dark as Windows is, in the Windows 11 style. [accepted by the owner, N413, 2026-12-02]
#ifndef WizardLook
  #define WizardLook "modern dynamic windows11"
#endif

[Setup]
; A fixed id: every version installs over the one before (it names the uninstall entry, ..._is1).
AppId={{18E858E0-7920-4437-A036-3495AA593B00}
AppName=OTheater
AppVersion={#SemVer}
AppVerName=OTheater {#SemVer}
VersionInfoVersion={#Version}
VersionInfoProductVersion={#Version}
VersionInfoProductTextVersion={#SemVer}
VersionInfoDescription=OTheater setup
; Only for me by default (no administrator; {autopf} is %LOCALAPPDATA%\Programs), or for all users
; (administrator; {autopf} is Program Files): Setup asks at the start, and a silent install takes
; /CURRENTUSER or /ALLUSERS (N413).
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog commandline
DefaultDirName={autopf}\OTheater
DisableDirPage=no
UsePreviousAppDir=yes
DefaultGroupName=OTheater
DisableProgramGroupPage=yes
; The license, shown with no acceptance (MPL-2.0 asks none; N413).
InfoBeforeFile={#License}
; A 64-bit setup for a 64-bit program.
SetupArchitecture=x64
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
WizardStyle={#WizardLook}
WizardSizePercent={#WizardSize}
ShowLanguageDialog=auto
; The PATH changes: Windows is told at the end of the install and of the removal.
ChangesEnvironment=yes
; A daemon that still runs is stopped by `ot service stop` (PrepareToInstall); the Restart Manager is
; the fallback, and nothing is started again by it.
CloseApplications=yes
RestartApplications=no
; A log in %TEMP% for every run (Setup Log <date> #<n>.txt); no password ever reaches it.
SetupLogging=yes
; For all users, `ot` still runs for the account that runs the setup (its data folder, its service): the
; user areas ({localappdata}) are meant, so the compiler need not warn about them.
UsedUserAreasWarning=no
UninstallDisplayName=OTheater
UninstallDisplayIcon={app}\ot.exe
Compression=lzma2/max
SolidCompression=yes

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "ptbr"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

#ifdef DesktopDir
[Types]
Name: "full"; Description: "{cm:TypeFull}"
Name: "custom"; Description: "{cm:TypeCustom}"; Flags: iscustom

[Components]
; Checked by default (the "full" type); a silent install takes /COMPONENTS="desktop" or /COMPONENTS="".
Name: "desktop"; Description: "{cm:CompDesktop}"; Types: full custom
#endif

[Files]
Source: "{#OtExe}"; DestDir: "{app}"; DestName: "ot.exe"; Flags: ignoreversion
Source: "{#JobLauncher}"; DestDir: "{app}"; DestName: "ot-job-launcher.exe"; Flags: ignoreversion
Source: "{#ServiceHost}"; DestDir: "{app}"; DestName: "ot-service-host.exe"; Flags: ignoreversion
Source: "{#License}"; DestDir: "{app}"; DestName: "LICENSE"; Flags: ignoreversion
Source: "{#Notices}"; DestDir: "{app}"; DestName: "THIRD_PARTY_NOTICES.md"; Flags: ignoreversion
#ifdef LauncherNotices
Source: "{#LauncherNotices}"; DestDir: "{app}"; DestName: "THIRD_PARTY_NOTICES-job-launcher.md"; Flags: ignoreversion
#endif
; The web interface, next to ot.exe: {app}\web\index.html (the daemon looks beside its executable).
Source: "{#WebDir}\*"; DestDir: "{app}\web"; Flags: ignoreversion recursesubdirs createallsubdirs
#ifdef DesktopDir
; The app folder as the packager left it, next to ot.exe: {app}\desktop\otheater.exe. The updater of P8 swaps
; this folder whole (previous\desktop, staging\desktop); the notices file is the one the release archive carries.
Source: "{#DesktopDir}\*"; DestDir: "{app}\desktop"; Components: desktop; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#DesktopNotices}"; DestDir: "{app}\desktop"; DestName: "THIRD_PARTY_NOTICES-desktop.md"; Components: desktop; Flags: ignoreversion
#endif

[Tasks]
Name: "startmenu"; Description: "{cm:TaskStartMenu}"

[Icons]
; A console window opens with each one: `ot web` opens the browser, `ot tui` is the terminal interface.
Name: "{group}\{cm:IconWeb}"; Filename: "{app}\ot.exe"; Parameters: "web"; WorkingDir: "{userdocs}"; Tasks: startmenu
Name: "{group}\{cm:IconTerminal}"; Filename: "{app}\ot.exe"; Parameters: "tui"; WorkingDir: "{userdocs}"; Tasks: startmenu
Name: "{group}\{cm:UninstallProgram,OTheater}"; Filename: "{uninstallexe}"; Tasks: startmenu
#ifdef DesktopDir
Name: "{group}\{cm:IconDesktop}"; Filename: "{app}\desktop\otheater.exe"; WorkingDir: "{userdocs}"; Components: desktop; Tasks: startmenu
#endif

[Registry]
; HKA: HKCU only for me, HKLM for all users. InstallScope is read by the updater (N303; P23b).
Root: HKA; Subkey: "Software\OTheater"; ValueType: string; ValueName: "Version"; ValueData: "{#SemVer}"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\OTheater"; ValueType: string; ValueName: "InstallDir"; ValueData: "{app}"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\OTheater"; ValueType: string; ValueName: "InstallScope"; ValueData: "{code:InstallScope}"; Flags: uninsdeletekey
#ifdef DesktopDir
; The protocol otheater:// opens the desktop app (it takes the address as its argument, and a second instance
; hands it to the first). HKA: HKCU\Software\Classes only for me, HKLM\Software\Classes for all users.
Root: HKA; Subkey: "Software\Classes\otheater"; ValueType: string; ValueData: "URL:OTheater"; Flags: uninsdeletekey; Components: desktop
Root: HKA; Subkey: "Software\Classes\otheater"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""; Components: desktop
Root: HKA; Subkey: "Software\Classes\otheater\DefaultIcon"; ValueType: string; ValueData: "{app}\desktop\otheater.exe,0"; Components: desktop
Root: HKA; Subkey: "Software\Classes\otheater\shell\open\command"; ValueType: string; ValueData: """{app}\desktop\otheater.exe"" ""%1"""; Components: desktop
#endif

[UninstallDelete]
; The app folder goes whole: an update (P8) swaps it, so its files are not all in the log of the setup.
Type: filesandordirs; Name: "{app}\web"
Type: filesandordirs; Name: "{app}\previous\web"
Type: filesandordirs; Name: "{app}\staging\web"
Type: filesandordirs; Name: "{app}\desktop"
Type: filesandordirs; Name: "{app}\previous\desktop"
Type: filesandordirs; Name: "{app}\staging\desktop"
; What an update leaves beside ot.exe (N303), one name each; the only pattern is the temporary journal
; of a killed writer. A file of the user stays, and the folder with it.
Type: files; Name: "{app}\update-state.json"
Type: files; Name: "{app}\update-state.json.*.tmp"
Type: files; Name: "{app}\update-apply.log"
Type: files; Name: "{app}\previous\ot.exe"
Type: files; Name: "{app}\staging\ot.exe"
Type: files; Name: "{app}\staging\manifest.json"
Type: files; Name: "{app}\staging\manifest.json.sig"
Type: dirifempty; Name: "{app}\previous"
Type: dirifempty; Name: "{app}\staging"
Type: dirifempty; Name: "{app}"

[CustomMessages]
en.VaultCaption=Secrets
en.VaultDescription=Where OTheater keeps the secrets of the accounts.
en.VaultSub=Where to keep the secrets of the accounts:
en.VaultKeep=Keep what is configured (on a new install, the Credential Manager)
en.VaultKeyring=The Windows Credential Manager
en.VaultFile=An encrypted file in the data folder (with a master password)
en.VaultAuto=Auto: the Credential Manager, or the file when it cannot be used
en.ServiceCaption=Service
en.ServiceDescription=The OTheater daemon can start by itself.
en.ServiceBox=Register the OTheater daemon as a service (it starts by itself)
en.ServiceLogon=When I log on (a task of my user; no administrator)
en.ServiceBoot=When the computer starts, with no one logged on (Windows asks for an administrator)
en.ServiceUserNote=The service is of your user, with your data folder. Installed for all users, it can also start with the computer, with no one logged on.
en.ServiceAllNote=The service is of your user (the one who runs the setup), with your data folder; each user registers their own with ot service install.
en.PasswordCaption=Master password
en.PasswordDescription=The master password of the encrypted file of the secrets.
en.PasswordSub=The encrypted file is created now with this password. Left empty, it is not created: ot asks for a password the first time it needs the vault. The password is never written to the log.
en.PasswordSubBoot=The service with no login opens the vault with this password, which Windows seals for your user. Type the master password of the encrypted file (a new one creates it).
en.PasswordFirst=Master password:
en.PasswordSecond=Type it again:
en.PasswordMismatch=The two passwords are not the same.
en.ServiceNoPassword=The vault is not the Credential Manager and no master password was given: the service is registered, but the vault stays locked until you run ot vault seal.%n%nGo on without the password?
en.VaultInitFailed=The encrypted vault was not created (ot vault init exited with %1): if it already exists, it has another master password. The install goes on; the log of the setup (in %TEMP%) says why.
en.TaskStartMenu=Shortcuts in the Start menu
en.IconWeb=OTheater (web)
en.IconTerminal=OTheater (terminal)
en.IconDesktop=OTheater
en.TypeFull=Full installation (with the desktop app)
en.TypeCustom=Custom installation
en.CompDesktop=Desktop app (a window of its own, and the otheater:// links)
en.AdaptersCaption=ACP adapters
en.AdaptersDescription=The clients run through their ACP adapters.
en.AdaptersSub=Download the ACP adapters now (from the npm registry; it needs the internet):
en.AdapterClaude=Claude Code (claude-agent-acp)
en.AdapterCodex=Codex (codex-acp)
en.StatusVault=Writing the choice of the vault...
en.StatusVaultInit=Creating the encrypted vault...
en.StatusAdapter=Downloading the ACP adapter %1 (it can take a minute)...
en.StatusService=Registering the service...
en.Finished=Open a new terminal and type ot to start (the terminals open before the install do not have the new PATH yet).
en.MemoFolderUser=Install folder (only for me):
en.MemoFolderAll=Install folder (for all users):
en.MemoData=Data folder (never touched):
en.MemoVault=Secrets:
en.MemoService=Service:
en.MemoServiceOff=not registered
en.MemoAdapters=ACP adapters to download:
en.MemoNone=none
en.BadParam=/%1=%2 is not accepted: use %3.
en.BootOnlyAll=boot only with /ALLUSERS
en.BootFailed=The service with no login was not set up: %1. The log of the setup (in %TEMP%) says why.
en.Boot4=the service was not registered (ot service install)
en.Boot5=no vault password; the service is registered, but the vault stays locked until ot vault seal
en.Boot6=the vault password was not sealed (ot vault seal)
ptbr.VaultCaption=Segredos
ptbr.VaultDescription=Onde o OTheater guarda os segredos das contas.
ptbr.VaultSub=Onde guardar os segredos das contas:
ptbr.VaultKeep=Manter o que está configurado (numa instalação nova, o Gerenciador de Credenciais)
ptbr.VaultKeyring=O Gerenciador de Credenciais do Windows
ptbr.VaultFile=Um arquivo cifrado na pasta de dados (com uma senha mestra)
ptbr.VaultAuto=Automático: o Gerenciador de Credenciais, ou o arquivo quando ele não puder ser usado
ptbr.ServiceCaption=Serviço
ptbr.ServiceDescription=O daemon do OTheater pode iniciar sozinho.
ptbr.ServiceBox=Registrar o daemon do OTheater como serviço (ele inicia sozinho)
ptbr.ServiceLogon=Quando eu entrar (uma tarefa do meu usuário; sem administrador)
ptbr.ServiceBoot=Quando o computador ligar, sem ninguém conectado (o Windows pede um administrador)
ptbr.ServiceUserNote=O serviço é do seu usuário, com a sua pasta de dados. Instalado para todos os usuários, ele também pode iniciar com o computador, sem ninguém conectado.
ptbr.ServiceAllNote=O serviço é do seu usuário (quem roda o setup), com a sua pasta de dados; cada usuário registra o seu com ot service install.
ptbr.PasswordCaption=Senha mestra
ptbr.PasswordDescription=A senha mestra do arquivo cifrado dos segredos.
ptbr.PasswordSub=O arquivo cifrado é criado agora com esta senha. Em branco, ele não é criado: o ot pede uma senha na primeira vez que precisar do cofre. A senha nunca vai para o log.
ptbr.PasswordSubBoot=O serviço sem login abre o cofre com esta senha, que o Windows sela para o seu usuário. Digite a senha mestra do arquivo cifrado (uma nova o cria).
ptbr.PasswordFirst=Senha mestra:
ptbr.PasswordSecond=Digite de novo:
ptbr.PasswordMismatch=As duas senhas não são iguais.
ptbr.ServiceNoPassword=O cofre não é o Gerenciador de Credenciais e nenhuma senha mestra foi dada: o serviço é registrado, mas o cofre fica trancado até você rodar ot vault seal.%n%nContinuar sem a senha?
ptbr.VaultInitFailed=O cofre cifrado não foi criado (o ot vault init saiu com %1): se ele já existe, tem outra senha mestra. A instalação continua; o log do setup (em %TEMP%) diz por quê.
ptbr.TaskStartMenu=Atalhos no Menu Iniciar
ptbr.IconWeb=OTheater (web)
ptbr.IconTerminal=OTheater (terminal)
ptbr.IconDesktop=OTheater
ptbr.TypeFull=Instalação completa (com o app desktop)
ptbr.TypeCustom=Instalação personalizada
ptbr.CompDesktop=App desktop (uma janela própria e os links otheater://)
ptbr.AdaptersCaption=Adaptadores ACP
ptbr.AdaptersDescription=Os clientes rodam pelos adaptadores ACP.
ptbr.AdaptersSub=Baixar os adaptadores ACP agora (do registro do npm; precisa de internet):
ptbr.AdapterClaude=Claude Code (claude-agent-acp)
ptbr.AdapterCodex=Codex (codex-acp)
ptbr.StatusVault=Gravando a escolha do cofre...
ptbr.StatusVaultInit=Criando o cofre cifrado...
ptbr.StatusAdapter=Baixando o adaptador ACP %1 (pode levar um minuto)...
ptbr.StatusService=Registrando o serviço...
ptbr.Finished=Abra um terminal novo e digite ot para começar (os terminais abertos antes da instalação ainda não têm o PATH novo).
ptbr.MemoFolderUser=Pasta da instalação (só para mim):
ptbr.MemoFolderAll=Pasta da instalação (para todos os usuários):
ptbr.MemoData=Pasta de dados (nunca é tocada):
ptbr.MemoVault=Segredos:
ptbr.MemoService=Serviço:
ptbr.MemoServiceOff=não registrado
ptbr.MemoAdapters=Adaptadores ACP a baixar:
ptbr.MemoNone=nenhum
ptbr.BadParam=/%1=%2 não é aceito: use %3.
ptbr.BootOnlyAll=boot só com /ALLUSERS
ptbr.BootFailed=O serviço sem login não foi preparado: %1. O log do setup (em %TEMP%) diz por quê.
ptbr.Boot4=o serviço não foi registrado (ot service install)
ptbr.Boot5=sem a senha do cofre; o serviço foi registrado, mas o cofre fica trancado até o ot vault seal
ptbr.Boot6=a senha do cofre não foi selada (ot vault seal)

[Code]
// The choices of the install (N322, N413) come from the pages or, in a silent install, from the command line:
//   /CURRENTUSER | /ALLUSERS                        (default /CURRENTUSER: only for me, no administrator)
//   /VAULT=keep|keyring|encrypted-file|auto        (default keep)
//   /LOGON_SERVICE=1|0                              (default 1; 0 or empty turns the service off)
//   /SERVICE_MODE=logon|boot                        (default logon; boot only with /ALLUSERS)
//   /PREFETCH_ADAPTERS=all|claude-code|codex|0      (default all; 1 is read as all, empty as 0)
// The master password never goes on the command line (Setup writes its command line to the log): it
// comes from the page or from the environment variable OT_VAULT_PASSWORD. With the encrypted file it
// creates the vault (`ot vault init`); with the service with no login, Windows seals it (`ot vault seal`).
// Another value stops the setup before anything is done (exit code 1).
//
// For all users, every `ot` runs elevated, for the account that runs the setup, with its data folder
// ({localappdata}). ExecAsOriginalUser is not used: the password reaches ot by a variable of this
// process, which the process of the original user does not see. [accepted, N413] When the elevation is by
// another account (a standard user typing the password of an administrator), the data folder and the
// service are of that account [N]; a standard user installs only for me.

const
  PasswordPipeVariable = 'OT_INSTALLER_SEAL';
  PasswordVariable = 'OT_VAULT_PASSWORD';
  // The exit code of a silent install whose service with no login was not set up is 20 + this code
  // (24, 25, 26), as the 1603 of the .msi was. [accepted, N413]
  BootExitBase = 20;

var
  VaultPage: TInputOptionWizardPage;
  ServicePage: TWizardPage;
  ServiceBox: TNewCheckBox;
  LogonRadio: TNewRadioButton;
  BootRadio: TNewRadioButton;
  PasswordPage: TInputQueryWizardPage;
  AdaptersPage: TInputOptionWizardPage;
  ParamVault: String;
  ParamLogonService: String;
  ParamServiceMode: String;
  ParamPrefetch: String;
  BootCode: Integer;

function SetEnvironmentVariable(lpName: String; lpValue: String): BOOL;
  external 'SetEnvironmentVariableW@kernel32.dll stdcall';
function ClearEnvironmentVariable(lpName: String; lpValue: Cardinal): BOOL;
  external 'SetEnvironmentVariableW@kernel32.dll stdcall';

function OtExe: String;
begin
  Result := ExpandConstant('{app}\ot.exe');
end;

function DataDir: String;
begin
  Result := ExpandConstant('{localappdata}\OTheater');
end;

// The value InstallScope of Software\OTheater: user (only for me, HKCU) or all (for all users, HKLM).
// The updater reads it (N303; P23b). [accepted, N413]
function InstallScope(Param: String): String;
begin
  if IsAdminInstallMode then
    Result := 'all'
  else
    Result := 'user';
end;

// Value is one of the names in Allowed ('a|b|c'); never empty, never with a '|'.
function OneOf(const Value, Allowed: String): Boolean;
begin
  Result := (Value <> '') and (Pos('|', Value) = 0) and (Pos('|' + Value + '|', '|' + Allowed + '|') > 0);
end;

function Refuse(const Name, Value, Allowed: String): Boolean;
var
  Text: String;
begin
  Text := FmtMessage(CustomMessage('BadParam'), [Name, Value, Allowed]);
  Log('Refused: ' + Text);
  SuppressibleMsgBox(Text, mbCriticalError, MB_OK, IDOK);
  Result := False;
end;

function InitializeSetup(): Boolean;
begin
  ParamVault := ExpandConstant('{param:VAULT|keep}');
  ParamLogonService := ExpandConstant('{param:LOGON_SERVICE|1}');
  ParamServiceMode := ExpandConstant('{param:SERVICE_MODE|logon}');
  ParamPrefetch := ExpandConstant('{param:PREFETCH_ADAPTERS|all}');
  if ParamPrefetch = '' then ParamPrefetch := '0';
  if ParamPrefetch = '1' then ParamPrefetch := 'all';
  BootCode := 0;
  Result := True;
  if not OneOf(ParamVault, 'keep|keyring|encrypted-file|auto') then
    Result := Refuse('VAULT', ParamVault, 'keep, keyring, encrypted-file, auto')
  else if (ParamLogonService <> '') and not OneOf(ParamLogonService, '0|1') then
    Result := Refuse('LOGON_SERVICE', ParamLogonService, '1, 0')
  else if not OneOf(ParamServiceMode, 'logon|boot') then
    Result := Refuse('SERVICE_MODE', ParamServiceMode, 'logon, boot')
  // The service with no login needs an administrator: only for all users (N413).
  else if (ParamServiceMode = 'boot') and not IsAdminInstallMode then
    Result := Refuse('SERVICE_MODE', ParamServiceMode, CustomMessage('BootOnlyAll'))
  else if not OneOf(ParamPrefetch, 'all|claude-code|codex|0') then
    Result := Refuse('PREFETCH_ADAPTERS', ParamPrefetch, 'all, claude-code, codex, 0');
end;

function VaultIndex(const Vault: String): Integer;
begin
  if Vault = 'keyring' then Result := 1
  else if Vault = 'encrypted-file' then Result := 2
  else if Vault = 'auto' then Result := 3
  else Result := 0;
end;

function ChosenVault: String;
begin
  if WizardSilent then
    Result := ParamVault
  else
    case VaultPage.SelectedValueIndex of
      1: Result := 'keyring';
      2: Result := 'encrypted-file';
      3: Result := 'auto';
    else
      Result := 'keep';
    end;
end;

function ServiceChosen: Boolean;
begin
  if WizardSilent then
    Result := ParamLogonService = '1'
  else
    Result := ServiceBox.Checked;
end;

function BootChosen: Boolean;
begin
  if not IsAdminInstallMode then
    Result := False
  else if WizardSilent then
    Result := ParamServiceMode = 'boot'
  else
    Result := BootRadio.Checked;
end;

function AdapterChosen(const Client: String): Boolean;
begin
  if WizardSilent then
    Result := (ParamPrefetch = 'all') or (ParamPrefetch = Client)
  else if Client = 'claude-code' then
    Result := AdaptersPage.Values[0]
  else
    Result := AdaptersPage.Values[1];
end;

// The master password is asked for the encrypted file (to create it) and for the service with no login
// when the vault may not be the Credential Manager (to seal it).
function PasswordWanted: Boolean;
var
  Vault: String;
begin
  Vault := ChosenVault;
  Result := (Vault = 'encrypted-file') or (ServiceChosen and BootChosen and (Vault <> 'keyring'));
end;

// The page's password, else the environment variable; never logged.
function ChosenPassword: String;
begin
  Result := '';
  if not WizardSilent then Result := PasswordPage.Values[0];
  if Result = '' then Result := GetEnv(PasswordVariable);
end;

procedure UpdateServiceControls;
begin
  LogonRadio.Enabled := ServiceBox.Checked;
  BootRadio.Enabled := ServiceBox.Checked;
end;

procedure ServiceControlClick(Sender: TObject);
begin
  UpdateServiceControls;
end;

procedure InitializeWizard;
var
  Top: Integer;
  Note: TNewStaticText;
begin
  VaultPage := CreateInputOptionPage(wpSelectDir, CustomMessage('VaultCaption'),
    CustomMessage('VaultDescription'), CustomMessage('VaultSub'), True, False);
  VaultPage.Add(CustomMessage('VaultKeep'));
  VaultPage.Add(CustomMessage('VaultKeyring'));
  VaultPage.Add(CustomMessage('VaultFile'));
  VaultPage.Add(CustomMessage('VaultAuto'));
  VaultPage.SelectedValueIndex := VaultIndex(ParamVault);

  ServicePage := CreateCustomPage(VaultPage.ID, CustomMessage('ServiceCaption'),
    CustomMessage('ServiceDescription'));
  ServiceBox := TNewCheckBox.Create(ServicePage);
  ServiceBox.Parent := ServicePage.Surface;
  ServiceBox.Caption := CustomMessage('ServiceBox');
  ServiceBox.Left := 0;
  ServiceBox.Top := 0;
  ServiceBox.Width := ServicePage.SurfaceWidth;
  ServiceBox.Height := ScaleY(17);
  ServiceBox.Checked := ParamLogonService = '1';
  ServiceBox.OnClick := @ServiceControlClick;
  Top := ServiceBox.Top + ScaleY(26);

  LogonRadio := TNewRadioButton.Create(ServicePage);
  LogonRadio.Parent := ServicePage.Surface;
  LogonRadio.Caption := CustomMessage('ServiceLogon');
  LogonRadio.Left := ScaleX(18);
  LogonRadio.Top := Top;
  LogonRadio.Width := ServicePage.SurfaceWidth - ScaleX(18);
  LogonRadio.Height := ScaleY(17);
  LogonRadio.Checked := (ParamServiceMode <> 'boot') or not IsAdminInstallMode;
  LogonRadio.OnClick := @ServiceControlClick;
  Top := Top + ScaleY(22);

  // The service with no login only for all users (an administrator); only for me, the logon task.
  BootRadio := TNewRadioButton.Create(ServicePage);
  BootRadio.Parent := ServicePage.Surface;
  BootRadio.Caption := CustomMessage('ServiceBoot');
  BootRadio.Left := ScaleX(18);
  BootRadio.Top := Top;
  BootRadio.Width := ServicePage.SurfaceWidth - ScaleX(18);
  BootRadio.Height := ScaleY(17);
  BootRadio.Checked := (ParamServiceMode = 'boot') and IsAdminInstallMode;
  BootRadio.Visible := IsAdminInstallMode;
  BootRadio.OnClick := @ServiceControlClick;
  if IsAdminInstallMode then Top := Top + ScaleY(30) else Top := Top + ScaleY(8);

  Note := TNewStaticText.Create(ServicePage);
  Note.Parent := ServicePage.Surface;
  Note.Left := 0;
  Note.Top := Top;
  Note.Width := ServicePage.SurfaceWidth;
  Note.AutoSize := False;
  Note.WordWrap := True;
  Note.Height := ScaleY(44);
  if IsAdminInstallMode then
    Note.Caption := CustomMessage('ServiceAllNote')
  else
    Note.Caption := CustomMessage('ServiceUserNote');

  PasswordPage := CreateInputQueryPage(ServicePage.ID, CustomMessage('PasswordCaption'),
    CustomMessage('PasswordDescription'), CustomMessage('PasswordSub'));
  PasswordPage.Add(CustomMessage('PasswordFirst'), True);
  PasswordPage.Add(CustomMessage('PasswordSecond'), True);

  AdaptersPage := CreateInputOptionPage(PasswordPage.ID, CustomMessage('AdaptersCaption'),
    CustomMessage('AdaptersDescription'), CustomMessage('AdaptersSub'), False, False);
  AdaptersPage.Add(CustomMessage('AdapterClaude'));
  AdaptersPage.Add(CustomMessage('AdapterCodex'));
  AdaptersPage.Values[0] := (ParamPrefetch = 'all') or (ParamPrefetch = 'claude-code');
  AdaptersPage.Values[1] := (ParamPrefetch = 'all') or (ParamPrefetch = 'codex');

  UpdateServiceControls;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = PasswordPage.ID) and not PasswordWanted;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = ServicePage.ID then
    UpdateServiceControls
  else if CurPageID = PasswordPage.ID then
  begin
    if ServiceChosen and BootChosen then
      PasswordPage.SubCaptionLabel.Caption := CustomMessage('PasswordSubBoot')
    else
      PasswordPage.SubCaptionLabel.Caption := CustomMessage('PasswordSub');
  end
  else if CurPageID = wpFinished then
    WizardForm.FinishedLabel.Caption := WizardForm.FinishedLabel.Caption + #13#10#13#10 + CustomMessage('Finished');
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if CurPageID <> PasswordPage.ID then exit;
  if PasswordPage.Values[0] <> PasswordPage.Values[1] then
  begin
    SuppressibleMsgBox(CustomMessage('PasswordMismatch'), mbError, MB_OK, IDOK);
    Result := False;
  end
  else if ServiceChosen and BootChosen and (PasswordPage.Values[0] = '') and (GetEnv(PasswordVariable) = '') then
    Result := SuppressibleMsgBox(CustomMessage('ServiceNoPassword'), mbConfirmation, MB_YESNO, IDYES) = IDYES;
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo,
  MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
var
  Folder, Service, Adapters: String;
begin
  if IsAdminInstallMode then
    Folder := CustomMessage('MemoFolderAll')
  else
    Folder := CustomMessage('MemoFolderUser');
  if not ServiceChosen then
    Service := CustomMessage('MemoServiceOff')
  else if BootChosen then
    Service := CustomMessage('ServiceBoot')
  else
    Service := CustomMessage('ServiceLogon');
  Adapters := '';
  if AdapterChosen('claude-code') then Adapters := CustomMessage('AdapterClaude');
  if AdapterChosen('codex') then
  begin
    if Adapters <> '' then Adapters := Adapters + ', ';
    Adapters := Adapters + CustomMessage('AdapterCodex');
  end;
  if Adapters = '' then Adapters := CustomMessage('MemoNone');
  Result := Folder + NewLine + Space + ExpandConstant('{app}') + NewLine + NewLine
    + CustomMessage('MemoData') + NewLine + Space + DataDir + NewLine + NewLine
    + CustomMessage('MemoVault') + NewLine + Space + VaultPage.CheckListBox.ItemCaption[VaultPage.SelectedValueIndex] + NewLine + NewLine
    + CustomMessage('MemoService') + NewLine + Space + Service + NewLine + NewLine
    + CustomMessage('MemoAdapters') + NewLine + Space + Adapters;
  if MemoComponentsInfo <> '' then
    Result := Result + NewLine + NewLine + MemoComponentsInfo;
  if MemoTasksInfo <> '' then
    Result := Result + NewLine + NewLine + MemoTasksInfo;
end;

// ---------- running ot ----------

// Runs `ot --data-dir <data> <Args>` hidden and waits; -1 when it could not start. Args never hold a
// secret, and what ot prints goes to the log (it never prints one either).
function RunOt(const Args: String): Integer;
var
  Output: TExecOutput;
  Code, I: Integer;
begin
  Log('Running: ot ' + Args);
  if ExecAndCaptureOutput(OtExe, '--data-dir "' + DataDir + '" ' + Args, '', SW_HIDE,
    ewWaitUntilTerminated, Code, Output) then
  begin
    Result := Code;
    for I := 0 to GetArrayLength(Output.StdOut) - 1 do
      Log('  ot: ' + Output.StdOut[I]);
    for I := 0 to GetArrayLength(Output.StdErr) - 1 do
      Log('  ot (stderr): ' + Output.StdErr[I]);
  end
  else
  begin
    Log('ot.exe did not start: ' + SysErrorMessage(Code));
    Result := -1;
  end;
  Log('ot ' + Args + ' exited with ' + IntToStr(Result));
end;

// `ot vault status --json` names the keyring (the vault needs no master password then).
function VaultIsKeyring: Boolean;
var
  Output: TExecOutput;
  Code, I: Integer;
  Text: String;
begin
  Text := '';
  if ExecAndCaptureOutput(OtExe, '--data-dir "' + DataDir + '" vault status --json', '', SW_HIDE,
    ewWaitUntilTerminated, Code, Output) then
    for I := 0 to GetArrayLength(Output.StdOut) - 1 do
      Text := Text + Output.StdOut[I];
  Log('ot vault status --json: ' + Text);
  Result := Pos('"keyring"', Text) > 0;
end;

function PowerShellQuote(const Value: String): String;
begin
  Result := Value;
  StringChangeEx(Result, '''', '''''', True);
  Result := '''' + Result + '''';
end;

// `ot vault <Action> --password-stdin` (seal or init) with the password on its standard input. The
// password goes to the child by a variable of this process only (set here, cleared right after), never
// in an argument: PowerShell writes it, UTF-8 without a BOM, to the input of ot.
function PipePassword(const Action, Password: String): Integer;
var
  Code: Integer;
  Command: String;
begin
  Command := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "'
    + '$OutputEncoding = New-Object System.Text.UTF8Encoding $false; '
    + '$env:' + PasswordPipeVariable + ' | & ' + PowerShellQuote(OtExe) + ' --data-dir ' + PowerShellQuote(DataDir)
    + ' vault ' + Action + ' --password-stdin; exit $LASTEXITCODE"';
  Log('Running: ot vault ' + Action + ' --password-stdin (the password by the standard input)');
  SetEnvironmentVariable(PasswordPipeVariable, Password);
  try
    if Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Command, '', SW_HIDE,
      ewWaitUntilTerminated, Code) then
      Result := Code
    else
      Result := -1;
  finally
    ClearEnvironmentVariable(PasswordPipeVariable, 0);
  end;
  Log('ot vault ' + Action + ' exited with ' + IntToStr(Result));
end;

// The service with no login (Phase 10b, P5), in the order of the .msi: the key, the seal, the task.
// 0: all went well; 4: the service was not set up; 5: no password; 6: the seal failed.
function InstallBootService: Integer;
var
  Password: String;
begin
  Result := 0;
  if RunOt('service install --autostart boot --config-only') <> 0 then
  begin
    Log('The key service.autostart: boot was not written');
    Result := 4;
    exit;
  end;
  if not VaultIsKeyring then
  begin
    Password := ChosenPassword;
    if Password = '' then
    begin
      Log('No vault password: the service is registered, but the vault stays locked until ot vault seal');
      Result := 5;
    end
    else if PipePassword('seal', Password) <> 0 then
      Result := 6;
  end;
  // The setup is already elevated (for all users only), so no UAC prompt shows. With
  // service.windows_mode: auto (the default) and a service-account password in the environment of
  // the setup (OT_SERVICE_PASSWORD, or the variable named by service.windows_scm_password_env), `ot
  // service install` registers the real Windows service (ot-service-host.exe; P23c, N413) instead of
  // the boot task; with no password it keeps the boot task and says so (service.scm_fallback). The
  // setup never reads or logs that password. [proposta]
  if RunOt('service install --no-start') <> 0 then
    Result := 4;
end;

procedure SetStatus(const Text: String);
begin
  WizardForm.StatusLabel.Caption := Text;
  WizardForm.FilenameLabel.Caption := '';
end;

// ---------- the PATH: of the user (only for me) or of the machine (for all users) ----------

function PathRoot: Integer;
begin
  if IsAdminInstallMode then
    Result := HKLM
  else
    Result := HKCU;
end;

function PathKey: String;
begin
  if IsAdminInstallMode then
    Result := 'SYSTEM\CurrentControlSet\Control\Session Manager\Environment'
  else
    Result := 'Environment';
end;

function SamePath(const A, B: String): Boolean;
begin
  Result := CompareText(RemoveBackslashUnlessRoot(Trim(A)), RemoveBackslashUnlessRoot(Trim(B))) = 0;
end;

// The entries of Path without Dir (empty entries dropped); Found says whether Dir was there.
function PathWithout(const Path, Dir: String; var Found: Boolean): String;
var
  Rest, Entry: String;
  P: Integer;
begin
  Result := '';
  Found := False;
  Rest := Path;
  while Rest <> '' do
  begin
    P := Pos(';', Rest);
    if P = 0 then
    begin
      Entry := Rest;
      Rest := '';
    end
    else
    begin
      Entry := Copy(Rest, 1, P - 1);
      Rest := Copy(Rest, P + 1, Length(Rest));
    end;
    if Trim(Entry) = '' then
      continue;
    if SamePath(Entry, Dir) then
      Found := True
    else
    begin
      if Result <> '' then Result := Result + ';';
      Result := Result + Entry;
    end;
  end;
end;

procedure AddToPath(const Dir: String);
var
  Path: String;
  Found: Boolean;
begin
  if not RegQueryStringValue(PathRoot, PathKey, 'Path', Path) then Path := '';
  PathWithout(Path, Dir, Found);
  if Found then exit;
  if (Path <> '') and (Path[Length(Path)] <> ';') then Path := Path + ';';
  if RegWriteExpandStringValue(PathRoot, PathKey, 'Path', Path + Dir) then
    Log('Added to the PATH (' + InstallScope('') + '): ' + Dir)
  else
    Log('The PATH (' + InstallScope('') + ') could not be written');
end;

procedure RemoveFromPath(const Dir: String);
var
  Path, Rest: String;
  Found: Boolean;
begin
  if not RegQueryStringValue(PathRoot, PathKey, 'Path', Path) then exit;
  Rest := PathWithout(Path, Dir, Found);
  if not Found then exit;
  // The Path of the machine is never deleted, even if only this entry was there.
  if (Rest = '') and not IsAdminInstallMode then
    RegDeleteValue(PathRoot, PathKey, 'Path')
  else
    RegWriteExpandStringValue(PathRoot, PathKey, 'Path', Rest);
  Log('Removed from the PATH (' + InstallScope('') + '): ' + Dir);
end;

// ---------- install and uninstall ----------

// After `ot service stop|uninstall`: waits ({#StopWait} s) until no process runs the ot.exe or the
// ot-job-launcher.exe and ot-service-host.exe of the install folder, then ends the ones left (by their full path, never by
// name). On the runner of 2026-12-02 the daemon the task started still held ot.exe after `ot service
// stop` ended with 0, and the setup and the uninstaller could not replace or remove it [V, by the log].
// Why it stays is not known [N]. [accepted, N413]
procedure EndInstalledProcesses;
var
  Code: Integer;
  Command: String;
begin
  if {#StopWait} <= 0 then exit;
  Command := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "'
    + '$exe = @(' + PowerShellQuote(ExpandConstant('{app}\ot.exe')) + ', '
    + PowerShellQuote(ExpandConstant('{app}\ot-job-launcher.exe')) + ', '
    + PowerShellQuote(ExpandConstant('{app}\ot-service-host.exe')) + ', '
    + PowerShellQuote(ExpandConstant('{app}\desktop\otheater.exe')) + '); '
    + '$end = (Get-Date).AddSeconds({#StopWait}); '
    + 'do { $left = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $exe -contains $_.Path }); '
    + 'if ($left.Count -eq 0) { exit 0 }; Start-Sleep -Milliseconds 500 } while ((Get-Date) -lt $end); '
    + '$left | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 1; '
    + 'if (@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $exe -contains $_.Path }).Count -eq 0) '
    + '{ exit 3 } else { exit 4 }"';
  Log('Waiting for the processes of the install folder to end ({#StopWait} s)');
  if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Command, '', SW_HIDE,
    ewWaitUntilTerminated, Code) then
    Code := -1;
  case Code of
    0: Log('No process of the install folder is running');
    3: Log('Processes of the install folder were still running and were ended');
    4: Log('Processes of the install folder are still running after they were ended');
  else
    Log('The wait for the processes of the install folder ended with ' + IntToStr(Code));
  end;
end;

// Over an earlier version: stop the daemon first, so no file is in use.
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if FileExists(OtExe) then
  begin
    RunOt('service stop');
    EndInstalledProcesses;
  end;
end;

// The encrypted file is created now with the master password (N413), if one was given. A failure (another
// password of a file that exists) only warns: the install goes on. [accepted, N413]
procedure InitEncryptedVault;
var
  Password: String;
  Code: Integer;
begin
  Password := ChosenPassword;
  if Password = '' then
  begin
    Log('No master password: the encrypted vault is created later, when ot first needs it');
    exit;
  end;
  SetStatus(CustomMessage('StatusVaultInit'));
  Code := PipePassword('init', Password);
  if Code <> 0 then
    SuppressibleMsgBox(FmtMessage(CustomMessage('VaultInitFailed'), [IntToStr(Code)]), mbError, MB_OK, IDOK);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Vault: String;
begin
  if CurStep <> ssPostInstall then exit;
  AddToPath(ExpandConstant('{app}'));
  // None of these fails the install: `ot vault use|init`, `ot adapters install` and
  // `ot service install` do it later.
  Vault := ChosenVault;
  if Vault <> 'keep' then
  begin
    SetStatus(CustomMessage('StatusVault'));
    RunOt('vault use ' + Vault);
  end;
  if Vault = 'encrypted-file' then
    InitEncryptedVault;
  if AdapterChosen('claude-code') then
  begin
    SetStatus(FmtMessage(CustomMessage('StatusAdapter'), ['Claude Code']));
    RunOt('adapters install claude-code');
  end;
  if AdapterChosen('codex') then
  begin
    SetStatus(FmtMessage(CustomMessage('StatusAdapter'), ['Codex']));
    RunOt('adapters install codex');
  end;
  if ServiceChosen then
  begin
    SetStatus(CustomMessage('StatusService'));
    if BootChosen then
    begin
      BootCode := InstallBootService;
      if BootCode <> 0 then
        SuppressibleMsgBox(FmtMessage(CustomMessage('BootFailed'), [CustomMessage('Boot' + IntToStr(BootCode))]),
          mbError, MB_OK, IDOK);
    end
    else
      RunOt('service install --no-start --autostart logon');
  end;
end;

// In a silent install, a service with no login that was not set up ends with 20 + its code.
function GetCustomSetupExitCode: Integer;
begin
  Result := 0;
  if WizardSilent and (BootCode <> 0) then
    Result := BootExitBase + BootCode;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usUninstall) and FileExists(OtExe) then
  begin
    RunOt('service uninstall');
    EndInstalledProcesses;
  end
  else if CurUninstallStep = usPostUninstall then
    RemoveFromPath(ExpandConstant('{app}'));
end;

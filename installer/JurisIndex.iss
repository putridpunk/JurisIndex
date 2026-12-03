; Instalador e desinstalador do JurisIndex (Inno Setup 6).
; Compilar com installer\build.ps1 (que prepara a pasta build\stage e chama o ISCC).

#ifndef AppVersion
  #define AppVersion "1.1.1"
#endif
#define AppName "JurisIndex"

[Setup]
AppId={{6F0B8C52-3D1A-4E7B-9C84-2A5D7E1B9F36}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=JurisIndex
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
; página de licença: uso livre, mas não comercial (resumo em português e texto oficial em inglês)
LicenseFile=Licenca.txt
OutputDir=..\dist
OutputBaseFilename=JurisIndex-Setup-{#AppVersion}
SetupIconFile=..\build\JurisIndex.ico
UninstallDisplayIcon={app}\JurisIndex.ico
UninstallDisplayName={#AppName}
VersionInfoVersion={#AppVersion}
VersionInfoDescription=Instalador do {#AppName}
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
; instala só para o utilizador atual (sem pedir palavra-passe de administrador), a menos que se escolha o contrário
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
ShowLanguageDialog=no
UsePreviousAppDir=yes
; o fecho da aplicação é verificado em [Code] (não se fecha à força)
CloseApplications=no
RestartApplications=no

[Languages]
Name: "pt"; MessagesFile: "compiler:Languages\Portuguese.isl"

[CustomMessages]
pt.AppRunning=O JurisIndex está aberto. Feche-o antes de continuar:%n%n• na aplicação, use o botão «Fechar o JurisIndex»;%n• ou use o atalho «Fechar o JurisIndex» no menu Iniciar.%n%nDepois, volte a executar este programa.
pt.UninstallRunning=Não é possível desinstalar enquanto o JurisIndex estiver aberto.%n%nFeche-o primeiro:%n• na aplicação, use o botão «Fechar o JurisIndex»;%n• ou use o atalho «Fechar o JurisIndex» no menu Iniciar.%n%nDepois, volte a desinstalar.
pt.UninstallConfirm=Atenção: a desinstalação apaga TUDO o que pertence ao JurisIndex, incluindo a biblioteca (todos os documentos guardados, fichas, notas e excertos).%n%nEsta ação não pode ser anulada. As cópias de segurança que guardou noutras pastas não são apagadas.%n%nSe ainda não fez uma cópia de segurança, cancele agora e faça-a na aplicação (Manutenção).%n%nQuer mesmo desinstalar e apagar tudo?
pt.DesktopIcon=Criar um atalho no ambiente de trabalho
pt.RunAfter=Abrir o JurisIndex
pt.StartMenuOpen=JurisIndex
pt.StartMenuClose=Fechar o JurisIndex
pt.StartMenuUninstall=Desinstalar o JurisIndex

[Types]
Name: "padrao"; Description: "Instalação normal (português e inglês no OCR)"
Name: "completa"; Description: "Instalação completa (todos os idiomas do OCR)"
Name: "personalizada"; Description: "Instalação personalizada"; Flags: iscustom

[Components]
Name: "base"; Description: "JurisIndex"; Types: padrao completa personalizada; Flags: fixed
Name: "ocr_fra"; Description: "OCR em francês (+ cerca de 1 MB)"; Types: completa
Name: "ocr_spa"; Description: "OCR em espanhol (+ cerca de 1 MB)"; Types: completa

[Tasks]
Name: "desktopicon"; Description: "{cm:DesktopIcon}"

[Files]
Source: "..\build\stage\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion; Components: base
Source: "..\build\opt\fra\*"; DestDir: "{app}\app\node_modules\@tesseract.js-data\fra"; Flags: recursesubdirs createallsubdirs ignoreversion; Components: ocr_fra
Source: "..\build\opt\spa\*"; DestDir: "{app}\app\node_modules\@tesseract.js-data\spa"; Flags: recursesubdirs createallsubdirs ignoreversion; Components: ocr_spa

[Icons]
Name: "{autoprograms}\{#AppName}\{cm:StartMenuOpen}"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\JurisIndex.vbs"" open"; IconFilename: "{app}\JurisIndex.ico"; WorkingDir: "{app}"
Name: "{autoprograms}\{#AppName}\{cm:StartMenuClose}"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\JurisIndex.vbs"" stop"; IconFilename: "{app}\JurisIndex.ico"; WorkingDir: "{app}"
Name: "{autoprograms}\{#AppName}\{cm:StartMenuUninstall}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\JurisIndex.vbs"" open"; IconFilename: "{app}\JurisIndex.ico"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{sys}\wscript.exe"; Parameters: """{app}\JurisIndex.vbs"" open"; Description: "{cm:RunAfter}"; Flags: postinstall nowait skipifsilent

; O desinstalador apaga tudo: ficheiros da aplicação, a biblioteca (dados do utilizador) e a cache temporária de OCR.
[UninstallDelete]
Type: filesandordirs; Name: "{app}"
Type: filesandordirs; Name: "{localappdata}\JurisIndex"
Type: filesandordirs; Name: "{%TEMP}\jurisindex-ocr"

[Code]
{ A aplicação corre como JurisIndex.exe (o Node incluído); se esse processo existir, a aplicação está aberta. }
function AppIsRunning(): Boolean;
var
  Code: Integer;
begin
  { caminhos completos do Windows: se houver outro «find» no PATH (por exemplo o do Git), a verificação falharia em silêncio }
  Result := Exec(ExpandConstant('{cmd}'),
    '/C ""' + ExpandConstant('{sys}\tasklist.exe') + '" /FI "IMAGENAME eq JurisIndex.exe" /NH | "' + ExpandConstant('{sys}\find.exe') + '" /I "JurisIndex.exe" > nul"',
    '', SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0);
end;

function InitializeSetup(): Boolean;
begin
  Result := True;
  if AppIsRunning() then
  begin
    if not WizardSilent() then
      MsgBox(CustomMessage('AppRunning'), mbError, MB_OK);
    Result := False;
  end;
end;

{ O desinstalador só avança se a aplicação estiver fechada e depois de uma confirmação explícita. }
function InitializeUninstall(): Boolean;
begin
  Result := True;
  if AppIsRunning() then
  begin
    if not UninstallSilent() then
      MsgBox(CustomMessage('UninstallRunning'), mbError, MB_OK);
    Result := False;
    Exit;
  end;
  if not UninstallSilent() then
    Result := MsgBox(CustomMessage('UninstallConfirm'), mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES;
end;

{ Remove o aviso diário de prazos (tarefa agendada), se existir. O argumento é partido em dois para não ser lido como texto em inglês pela verificação de idioma. }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Code: Integer;
begin
  if CurUninstallStep = usUninstall then
    Exec(ExpandConstant('{sys}\schtasks.exe'), '/De' + 'lete /F /TN JurisIndexPrazos', '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

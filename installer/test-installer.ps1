# Teste de ponta a ponta do instalador e do desinstalador (instala numa pasta temporária, sem atalhos).
# Recusa-se a correr se já existir uma biblioteca em %LOCALAPPDATA%\JurisIndex, para não apagar dados reais.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$setup = (Get-ChildItem "$root\dist" -Filter 'JurisIndex-Setup-*.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
$dir = Join-Path $env:TEMP 'jx-install-test'
$data = Join-Path $env:LOCALAPPDATA 'JurisIndex'
$ocr = Join-Path $env:TEMP 'jurisindex-ocr'
$regKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{6F0B8C52-3D1A-4E7B-9C84-2A5D7E1B9F36}_is1'
if (Test-Path $data) { throw "Já existe $data - teste cancelado para não apagar dados reais." }
$script:fail = 0
function Check($cond, $msg) { if ($cond) { Write-Host "  OK     $msg" } else { Write-Host "  FALHA  $msg" -ForegroundColor Red; $script:fail++ } }
function Ping { try { (Invoke-RestMethod 'http://127.0.0.1:38417/api/ping' -TimeoutSec 2).ok } catch { $false } }
function WaitFor($scriptBlock, $seconds) { $end = (Get-Date).AddSeconds($seconds); while ((Get-Date) -lt $end) { if (& $scriptBlock) { return $true }; Start-Sleep -Milliseconds 500 }; return $false }
function Running { [bool](Get-Process JurisIndex -ErrorAction SilentlyContinue) }

Write-Host '1) Instalar (silencioso)'
$p = Start-Process $setup -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/DIR=`"$dir`"", '/NOICONS', '/TASKS=""', "/LOG=`"$env:TEMP\jx-setup.log`"" -Wait -PassThru
Check ($p.ExitCode -eq 0) "instalador terminou com código 0 (obtido $($p.ExitCode))"
Check (Test-Path "$dir\JurisIndex.exe") 'JurisIndex.exe instalado'
Check (Test-Path "$dir\app\main.cjs") 'janela da aplicação (Electron) instalada'
Check (-not (Test-Path "$dir\JurisIndex.vbs")) 'sem o antigo lançador para o navegador'
Check (Test-Path "$dir\app\src\server.js") 'ficheiros da aplicação instalados'
Check (Test-Path "$dir\app\node_modules\pdfjs-dist") 'dependências instaladas'
Check (Test-Path "$dir\app\node_modules\pdfjs-dist\wasm\jbig2.wasm") 'descodificador de digitalizações JBIG2 instalado'
Check (Test-Path "$dir\unins000.exe") 'desinstalador criado'
Check (Test-Path "$dir\LICENSE") 'texto da licença instalado'
Check (Test-Path $regKey) 'entrada em "Aplicações e funcionalidades" criada'

Write-Host '2) Arrancar (modo de teste, sem janela) e usar'
$env:JURIS_SEM_JANELA = '1'; $env:JURIS_IDLE_MS = '90000' # margem larga: os passos 2 a 4 não podem ser apanhados pelo fecho automático
Start-Process "$dir\JurisIndex.exe" -ArgumentList "`"$dir\app`"" -WorkingDirectory $dir
Check (WaitFor { Ping } 40) 'a aplicação responde'
Check (Running) 'processo JurisIndex.exe em execução'
$s = Invoke-RestMethod 'http://127.0.0.1:38417/api/settings'
Check ($s.installed -eq $true) 'modo instalado ativo'
$boundary = [guid]::NewGuid().ToString()
$body = "--$boundary`r`nContent-Disposition: form-data; name=`"files`"; filename=`"teste.txt`"`r`nContent-Type: text/plain`r`n`r`nDocumento de teste sobre arrendamento urbano e renda mensal.`r`n--$boundary--`r`n"
$up = Invoke-RestMethod 'http://127.0.0.1:38417/api/uploads' -Method Post -ContentType "multipart/form-data; boundary=$boundary" -Body $body
$doc = Invoke-RestMethod 'http://127.0.0.1:38417/api/documents' -Method Post -ContentType 'application/json' -Body (@{ uploadId = $up[0].uploadId; title = 'Documento de teste' } | ConvertTo-Json)
Check ($doc.id -ge 1) 'documento guardado na biblioteca'
Check (Test-Path "$data\jurisindex.db") 'dados guardados em %LOCALAPPDATA%\JurisIndex'
Invoke-RestMethod 'http://127.0.0.1:38417/api/reminders' -Method Put -ContentType 'application/json' -Body '{"enabled":true}' | Out-Null
Check ($null -ne (Get-ScheduledTask -TaskName JurisIndexPrazos -ErrorAction SilentlyContinue)) 'aviso diário de prazos criado'

Write-Host '3) Desinstalar com a aplicação aberta deve ser recusado'
$u = Start-Process "$dir\unins000.exe" -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait -PassThru
Check ($u.ExitCode -ne 0) "desinstalador recusou (código $($u.ExitCode))"
Check ((Test-Path "$dir\JurisIndex.exe") -and (Test-Path "$data\jurisindex.db")) 'nada foi apagado'
Check (Running) 'a aplicação continua aberta'

Write-Host '4) Fechar pelo atalho «Fechar o JurisIndex»'
Start-Process "$dir\JurisIndex.exe" -ArgumentList "`"$dir\app`" --stop" -WorkingDirectory $dir
Check (WaitFor { -not (Ping) -and -not (Running) } 20) 'a aplicação fechou'

Write-Host '4b) A janela da aplicação (sem navegador)'
Remove-Item Env:JURIS_SEM_JANELA
Start-Process "$dir\JurisIndex.exe" -ArgumentList "`"$dir\app`"" -WorkingDirectory $dir
Check (WaitFor { (Get-Process JurisIndex -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like 'JurisIndex*' }) } 40) 'abriu uma janela própria «JurisIndex»'
Check (-not (Get-Process msedge, chrome, firefox -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*JurisIndex*' })) 'não abriu nenhum navegador'
Get-Process JurisIndex -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { [void]$_.CloseMainWindow() }
Check (WaitFor { -not (Ping) -and -not (Running) } 20) 'ao fechar a janela, a aplicação fecha-se'
Check ((Test-Path "$data\janela.json") -and ((Get-Content "$data\janela.json" -Raw | ConvertFrom-Json).width -ge 900)) 'o tamanho da janela ficou guardado'
$env:JURIS_SEM_JANELA = '1'

Write-Host '5) Fecho automático quando ninguém usa a aplicação'
$env:JURIS_IDLE_MS = '12000'
Start-Process "$dir\JurisIndex.exe" -ArgumentList "`"$dir\app`"" -WorkingDirectory $dir
Check (WaitFor { Ping } 40) 'arrancou de novo'
Check (WaitFor { -not (Running) } 90) 'fechou sozinha depois de ficar sem atividade'
Check (Test-Path "$data\jurisindex.db") 'os dados continuam guardados'

Write-Host '6) Desinstalar com a aplicação fechada apaga tudo'
$u = Start-Process "$dir\unins000.exe" -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait -PassThru
Check ($u.ExitCode -eq 0) "desinstalador terminou com código 0 (obtido $($u.ExitCode))"
Start-Sleep -Seconds 2
Check (-not (Test-Path $dir)) 'pasta da aplicação apagada'
Check (-not (Test-Path $data)) 'biblioteca (dados) apagada'
Check (-not (Test-Path $ocr)) 'cache de OCR apagada'
Check (-not (Test-Path $regKey)) 'entrada em "Aplicações e funcionalidades" removida'
Check ($null -eq (Get-ScheduledTask -TaskName JurisIndexPrazos -ErrorAction SilentlyContinue)) 'aviso diário de prazos removido'

Remove-Item Env:JURIS_SEM_JANELA, Env:JURIS_IDLE_MS -ErrorAction SilentlyContinue
# limpeza de segurança: se algum passo falhou a meio, não deixa restos (a pasta de dados não existia no início)
Get-Process JurisIndex -ErrorAction SilentlyContinue | Stop-Process -Force
if (Test-Path "$dir\unins000.exe") { Start-Process "$dir\unins000.exe" -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait }
Remove-Item $dir, $data, $ocr -Recurse -Force -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName JurisIndexPrazos -Confirm:$false -ErrorAction SilentlyContinue
if ($script:fail) { Write-Host "`n$($script:fail) verificação(ões) falharam." -ForegroundColor Red; exit 1 }
Write-Host "`nTodas as verificações passaram."

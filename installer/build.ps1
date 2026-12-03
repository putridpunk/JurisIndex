# Constrói o instalador do JurisIndex (dist\JurisIndex-Setup-<versão>.exe).
# Requisitos: Node.js, npm e Inno Setup 6 (https://jrsoftware.org/isinfo.php).
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe") |
  Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 não encontrado. Instale-o a partir de https://jrsoftware.org/isinfo.php' }

Write-Host "A preparar a pasta de instalação..."
Remove-Item build -Recurse -Force -ErrorAction SilentlyContinue
$stage = Join-Path $root 'build\stage'
New-Item -ItemType Directory -Force "$stage\app" | Out-Null

node installer/make-icon.mjs build/JurisIndex.ico
Copy-Item build\JurisIndex.ico $stage
Copy-Item src, public -Destination "$stage\app" -Recurse
Copy-Item package.json, package-lock.json, README.md, installer\launcher.js -Destination "$stage\app"
Copy-Item installer\JurisIndex.vbs $stage
Copy-Item LICENSE $stage

Write-Host "A instalar as dependências (só as necessárias em produção)..."
Push-Location "$stage\app"
npm ci --omit=dev --no-audit --no-fund --loglevel=error
if ($LASTEXITCODE -ne 0) { throw 'npm ci falhou' }
Pop-Location

# poda: usamos os dados de OCR "best_int"; a versão normal duplicaria o tamanho
Get-ChildItem "$stage\app\node_modules\@tesseract.js-data\*\4.0.0" -Directory -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force

# idiomas de OCR opcionais (francês e espanhol): ficam fora do pacote principal e são componentes do instalador
foreach ($l in 'fra', 'spa') {
  $src = "$stage\app\node_modules\@tesseract.js-data\$l"
  if (Test-Path $src) {
    New-Item -ItemType Directory -Force "$root\build\opt" | Out-Null
    Move-Item $src "$root\build\opt\$l"
  }
}

# Node portátil com outro nome: o desinstalador reconhece a aplicação aberta por este nome de processo
$node = node -p "process.execPath"
Copy-Item $node "$stage\JurisIndex.exe"

# Teste rápido: a aplicação empacotada tem de conseguir carregar-se (apanha dependências em falta).
Write-Host "A verificar que a aplicação empacotada arranca..."
$env:JURIS_DATA = Join-Path $env:TEMP ("jx-smoke-" + [guid]::NewGuid().ToString('N'))
Push-Location "$stage\app"
& "$stage\JurisIndex.exe" -e "import('./src/server.js').then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); })"
$smoke = $LASTEXITCODE
Pop-Location
Remove-Item $env:JURIS_DATA -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item Env:JURIS_DATA
if ($smoke -ne 0) { throw 'A aplicação empacotada não arranca (ver a mensagem acima).' }

Write-Host "A compilar o instalador..."
& $iscc /Q "/DAppVersion=$version" installer\JurisIndex.iss
if ($LASTEXITCODE -ne 0) { throw 'A compilação do instalador falhou' }
$out = Get-ChildItem dist -Filter "JurisIndex-Setup-*.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
Write-Host ("Instalador criado: {0} ({1:N0} MB)" -f $out.FullName, ($out.Length / 1MB))

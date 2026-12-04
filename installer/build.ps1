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
Copy-Item package.json, package-lock.json, README.md, main.cjs -Destination "$stage\app"
Copy-Item LICENSE $stage

Write-Host "A instalar as dependências (só as necessárias em produção)..."
Push-Location "$stage\app"
npm ci --omit=dev --no-audit --no-fund --loglevel=error
if ($LASTEXITCODE -ne 0) { throw 'npm ci falhou' }
Pop-Location

# poda: usamos os dados de OCR "best_int"; a versão normal duplicaria o tamanho
Get-ChildItem "$stage\app\node_modules\@tesseract.js-data\*\4.0.0" -Directory -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force

# poda do que só serve para programar e nunca é lido na aplicação instalada (o instalador fica mais pequeno e a instalação mais rápida)
$nm = "$stage\app\node_modules"
Get-ChildItem $nm -Recurse -Include *.map, *.d.ts, *.d.mts, *.d.cts -File -ErrorAction SilentlyContinue | Remove-Item -Force
Remove-Item "$nm\@types" -Recurse -Force -ErrorAction SilentlyContinue
# o OCR usa sempre o motor LSTM (createWorker com o modo 1): as variantes do motor antigo nunca são carregadas
Get-ChildItem "$nm\tesseract.js-core" -Filter 'tesseract-core*' -File | Where-Object { $_.Name -notlike '*-lstm*' } | Remove-Item -Force
# o docx traz cada módulo em quatro formatos; o servidor só carrega o ESM («.mjs») e o CommonJS («.cjs»)
Get-ChildItem "$nm\docx\dist" -File | Where-Object { $_.Name -like '*.iife.js' -or $_.Name -like '*.umd.cjs' } | Remove-Item -Force
# o pdf-lib usa a pasta «cjs» (a pasta «dist» é a versão para navegadores)
Remove-Item "$nm\pdf-lib\dist" -Recurse -Force -ErrorAction SilentlyContinue

# idiomas de OCR opcionais (francês e espanhol): ficam fora do pacote principal e são componentes do instalador
foreach ($l in 'fra', 'spa') {
  $src = "$stage\app\node_modules\@tesseract.js-data\$l"
  if (Test-Path $src) {
    New-Item -ItemType Directory -Force "$root\build\opt" | Out-Null
    Move-Item $src "$root\build\opt\$l"
  }
}

# O Electron dá a janela própria da aplicação e também corre o servidor (em modo Node). Fica com o nome JurisIndex.exe:
# o desinstalador reconhece a aplicação aberta por este nome de processo.
$electron = Join-Path $root 'node_modules\electron\dist'
if (-not (Test-Path "$electron\electron.exe")) { throw 'Electron não encontrado. Execute «npm install» e, se for preciso, «node node_modules\electron\install.js».' }
Copy-Item "$electron\*" $stage -Recurse -Force
Move-Item "$stage\electron.exe" "$stage\JurisIndex.exe" -Force
# idiomas da interface do Chromium: só o português e o inglês (o resto pesa dezenas de MB)
Get-ChildItem "$stage\locales" -Filter *.pak | Where-Object { $_.Name -notin 'pt-PT.pak', 'pt-BR.pak', 'en-US.pak' } | Remove-Item -Force
# o compilador de sombreadores do WebGPU (25 MB): a aplicação não usa WebGPU
Remove-Item "$stage\dxcompiler.dll", "$stage\dxil.dll" -Force -ErrorAction SilentlyContinue

# Teste rápido: a aplicação empacotada tem de conseguir carregar-se (apanha dependências em falta).
Write-Host "A verificar que a aplicação empacotada arranca..."
$env:JURIS_DATA = Join-Path $env:TEMP ("jx-smoke-" + [guid]::NewGuid().ToString('N'))
$env:ELECTRON_RUN_AS_NODE = '1'
Push-Location "$stage\app"
& "$stage\JurisIndex.exe" -e "import('./src/server.js').then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); })"
$smoke = $LASTEXITCODE
Pop-Location
Remove-Item $env:JURIS_DATA -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item Env:JURIS_DATA, Env:ELECTRON_RUN_AS_NODE
if ($smoke -ne 0) { throw 'A aplicação empacotada não arranca (ver a mensagem acima).' }

Write-Host "A compilar o instalador..."
& $iscc /Q "/DAppVersion=$version" installer\JurisIndex.iss
if ($LASTEXITCODE -ne 0) { throw 'A compilação do instalador falhou' }
$out = Get-ChildItem dist -Filter "JurisIndex-Setup-*.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
Write-Host ("Instalador criado: {0} ({1:N0} MB)" -f $out.FullName, ($out.Length / 1MB))

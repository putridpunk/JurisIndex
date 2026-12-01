# Digitaliza uma pagina com o scanner (WIA do Windows) e grava-a em -Out (PNG).
# Codigos de saida: 0 = ok, 2 = cancelado pelo utilizador, 3 = nenhum scanner disponivel, 1 = outro erro.
param([string]$Out)
$ErrorActionPreference = 'Stop'
try {
  $dlg = New-Object -ComObject WIA.CommonDialog
  # dispositivo = scanner (1), cor (1), sem preferencia de formato do ecra (0), grava em PNG
  $img = $dlg.ShowAcquireImage(1, 1, 0, '{B96B3CAF-0728-11D3-9D7B-0000F81EF32E}', $false, $true, $false)
  if ($null -eq $img) { exit 2 }
  if (Test-Path $Out) { Remove-Item $Out -Force }
  $img.SaveFile($Out)
  exit 0
} catch {
  if ($_.Exception.Message -match '0x80210015|80210015') { exit 3 }
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}

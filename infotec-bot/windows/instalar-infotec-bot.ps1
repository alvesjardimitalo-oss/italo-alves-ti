# =============================================================================
#  Bot da Ítalo InfoTec • Instalador no Windows 11
# -----------------------------------------------------------------------------
#  Abra o "Terminal (Administrador)" (botão direito no Iniciar) e cole:
#
#    irm https://raw.githubusercontent.com/alvesjardimitalo-oss/italo-alves-ti/main/infotec-bot/windows/instalar-infotec-bot.ps1 | iex
#
#  O que ele faz (pode rodar de novo):
#    1. instala Node.js e Git (winget), se faltarem
#    2. baixa só a pasta infotec-bot do GitHub
#    3. aproveita o .env e a chave do Firebase da pasta antiga (bot-italoinfotec)
#    4. fecha o bot antigo, liga o novo junto com o Windows (mesmo sem ninguém entrar) e reinicia se cair
#    5. cria a pasta "Bot InfoTec" na Área de Trabalho com Status/Log/Reiniciar/Parar/Atualizar/Assumir
#  A pasta antiga não é apagada; só os arquivos de ligar dela ganham ".antigo" no nome.
#  Nenhum segredo fica neste arquivo nem no GitHub.
# =============================================================================
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$Repo    = 'https://github.com/alvesjardimitalo-oss/italo-alves-ti.git'
$Base    = Join-Path $env:LOCALAPPDATA 'InfotecBot'
$Clone   = Join-Path $Base 'repo'
$App     = Join-Path $Clone 'infotec-bot'
$Logs    = Join-Path $Base 'logs'
$Runner  = Join-Path $Base 'executar.ps1'
$Manage  = Join-Path $Base 'gerenciar.ps1'
$Task    = 'Bot InfoTec'
$Port    = 3110
$EnvFile = Join-Path $Base '.env'
$Chave   = Join-Path $Base 'firebase-chave.json'
$KarenEnv = Join-Path $env:LOCALAPPDATA 'KarenBot\.env'
$Vbs     = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\bot-italoinfotec.vbs'
$Utf8    = New-Object System.Text.UTF8Encoding($false)

function Passo([string]$t){ Write-Host ''; Write-Host "▶ $t" -ForegroundColor Magenta }
function Ok([string]$t){ Write-Host "  ✔ $t" -ForegroundColor Green }
function Aviso([string]$t){ Write-Host "  ! $t" -ForegroundColor Yellow }
function Falha([string]$t){ Write-Host "  ✖ $t" -ForegroundColor Red; throw $t }
function Atualizar-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User') }
function Versao-Node { if ((Get-Command node -ErrorAction SilentlyContinue) -and ((& node -v) -match '^v(\d+)')) { [int]$Matches[1] } else { 0 } }
function Checar([string]$msg){ if ($LASTEXITCODE -ne 0) { Falha $msg } }
function Instalar([string]$id, [string]$nome) {
  Write-Host "  instalando $nome..."
  winget install --id $id -e --silent --accept-package-agreements --accept-source-agreements --disable-interactivity | Out-Null
  Atualizar-Path
}

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Falha 'Abra o "Terminal (Administrador)": botão direito no Iniciar > Terminal (Administrador). Depois cole o comando de novo.' }
New-Item -ItemType Directory -Force -Path $Base, $Logs | Out-Null

# ---------------------------------------------------------------------------
Passo '1/5 Programas (Node.js e Git)'
Atualizar-Path
$nodeOk = (Versao-Node) -ge 22
if (-not $nodeOk) {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { Falha 'winget não encontrado. Atualize o "Instalador de Aplicativo" pela Microsoft Store e tente de novo.' }
  Instalar 'OpenJS.NodeJS.LTS' 'Node.js'
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Instalar 'Git.Git' 'Git' }
if ((Versao-Node) -lt 22) { Falha 'O Node.js 22 ou mais novo não ficou disponível. Feche o Terminal, abra de novo como Administrador e rode o comando outra vez.' }
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Falha 'O Git não ficou disponível. Feche o Terminal, abra de novo como Administrador e rode o comando outra vez.' }
Ok ("Node " + (& node -v) + " e " + (& git --version) + ".")

# ---------------------------------------------------------------------------
Passo '2/5 Código do bot'
function Parar-Bot {
  try { Stop-ScheduledTask -TaskName $Task -ErrorAction SilentlyContinue } catch {}
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*infotec-bot*index.js*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*InfotecBot*executar.ps1*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
Parar-Bot
if (Test-Path (Join-Path $Clone '.git')) {
  git -C $Clone pull --ff-only; Checar 'Não consegui atualizar o código (git pull).'
} else {
  git clone --depth 1 --filter=blob:none --sparse $Repo $Clone; Checar 'Não consegui baixar o código do GitHub.'
  git -C $Clone sparse-checkout set infotec-bot; Checar 'Não consegui separar a pasta do bot.'
}
Push-Location $App
try {
  & npm.cmd install --omit=dev --no-audit --no-fund --loglevel=error; Checar 'Falha ao instalar as dependências (npm install).'
  & npm.cmd run -s check; Checar 'O código do bot não passou na conferência (npm run check).'
} finally { Pop-Location }
Ok ('Bot baixado: ' + (git -C $Clone log -1 --format='%h %s'))

# ---------------------------------------------------------------------------
Passo '3/5 Variáveis do bot (.env)'
function Valor([string]$arquivo, [string]$chave) {
  if (-not (Test-Path $arquivo)) { return '' }
  $l = Get-Content -Path $arquivo -Encoding UTF8 | Where-Object { $_ -match "^\s*$chave\s*=" } | Select-Object -First 1
  if ($l) { return ($l -replace "^\s*$chave\s*=\s*", '').Trim() } else { return '' }
}

# Pasta antiga: o atalho de iniciar com o Windows diz onde ela está; senão, procura nas pastas do usuário.
function Achar-Antiga {
  $candidatas = @()
  if (Test-Path $Vbs) { $m = [regex]::Match((Get-Content $Vbs -Raw), 'CurrentDirectory = "([^"]+)"'); if ($m.Success) { $candidatas += $m.Groups[1].Value } }
  $raizes = 'Desktop','MyDocuments' | ForEach-Object { [Environment]::GetFolderPath($_) }
  $raizes += Join-Path $env:USERPROFILE 'Downloads'
  foreach ($r in $raizes) { if ($r -and (Test-Path $r)) {
    $candidatas += Get-ChildItem -Path $r -Directory -Recurse -Depth 3 -ErrorAction SilentlyContinue | Where-Object { $_.Name -like '*bot-italoinfotec*' } | ForEach-Object { $_.FullName } } }
  $candidatas | Where-Object { Test-Path (Join-Path $_ '.env') } | Select-Object -First 1
}
function Ler-Chave([string]$texto) {
  try { $j = $texto | ConvertFrom-Json; return [bool]($j.client_email -and $j.private_key) } catch { return $false }
}
function Completo { (Valor $EnvFile 'BOT_TOKEN') -and (Valor $EnvFile 'GUILD_ID') -and (Test-Path $Chave) }
$Antiga = Achar-Antiga
if (-not (Completo)) {
  if (-not $Antiga) {
    Aviso 'Não achei a pasta antiga (bot-italoinfotec). Se ela estiver neste PC ou num pendrive, cole o caminho dela. Se não, aperte ENTER.'
    $p = (Read-Host '  Pasta').Trim('" ')
    if ($p -and (Test-Path (Join-Path $p '.env'))) { $Antiga = $p }
  }
  $deOnde = if ($Antiga) { Join-Path $Antiga '.env' } else { $EnvFile }
  if (-not (Test-Path $Chave) -and $Antiga) {
    $arquivos = @()
    $rel = Valor $deOnde 'FIREBASE_CHAVE'
    if ($rel) { $arquivos += if ([IO.Path]::IsPathRooted($rel)) { $rel } else { Join-Path $Antiga $rel } }
    $arquivos += Get-ChildItem -Path $Antiga -File -Filter '*.json*' | Where-Object { $_.Name -like '*firebase*' } | ForEach-Object { $_.FullName }
    foreach ($a in $arquivos) { if ((Test-Path $a) -and (Ler-Chave (Get-Content $a -Raw -Encoding UTF8))) { Copy-Item $a $Chave -Force; Ok 'Chave do Firebase copiada da pasta antiga.'; break } }
  }
  if (-not (Test-Path $Chave)) {
    $daKaren = Valor $KarenEnv 'FIREBASE_SERVICE_ACCOUNT_JSON'
    if ($daKaren -and (Ler-Chave $daKaren)) { [IO.File]::WriteAllText($Chave, $daKaren, $Utf8); Ok 'Chave do Firebase reaproveitada do bot da Karen (mesmo projeto).' }
    else { Falha "Falta a chave do Firebase. Copie o arquivo do outro PC para $Chave e rode o instalador de novo." }
  }
  $servidor = Valor $deOnde 'GUILD_ID'
  if (-not $servidor) { $servidor = Valor (Join-Path $App '.env.example') 'GUILD_ID' }
  $modelo = @(
    '# Preencha depois do sinal de = (sem espaços nem aspas). Depois: Ctrl+S e FECHE o Bloco de Notas.',
    ('BOT_TOKEN=' + (Valor $deOnde 'BOT_TOKEN')),
    ('GUILD_ID=' + $servidor),
    ('INSTANCIA_NOME=' + (Valor $deOnde 'INSTANCIA_NOME')),
    ('PRIORIDADE=' + (Valor $deOnde 'PRIORIDADE')),
    "FIREBASE_CHAVE=$Chave",
    "PORT=$Port"
  )
  [IO.File]::WriteAllLines($EnvFile, $modelo, $Utf8)
  for ($i = 1; $i -le 3 -and -not (Completo); $i++) {
    Write-Host '  Abrindo o Bloco de Notas: preencha BOT_TOKEN e GUILD_ID, salve (Ctrl+S) e feche.' -ForegroundColor Cyan
    Start-Process notepad.exe -ArgumentList "`"$EnvFile`"" -Wait
  }
  if (-not (Completo)) { Falha "Variáveis não preenchidas. Edite $EnvFile e rode o instalador de novo." }
  # Pergunta sempre: a pasta costuma ser copiada de um PC para o outro com o nome errado.
  do { $qual = Read-Host '  Este PC é o do [1] trabalho ou o de [2] casa? (digite 1 ou 2)' } until ($qual -in '1','2')
  $nomePC = if ($qual -eq '1') { 'PC do Trabalho' } else { 'PC de Casa' }
  $linhas = Get-Content $EnvFile -Encoding UTF8 | ForEach-Object { if ($_ -match '^\s*INSTANCIA_NOME\s*=') { "INSTANCIA_NOME=$nomePC" } elseif ($_ -match '^\s*PRIORIDADE\s*=') { "PRIORIDADE=$qual" } else { $_ } }
  [IO.File]::WriteAllLines($EnvFile, [string[]]$linhas, $Utf8)
} else { Ok "Variáveis já existem (mantidas). Para editar: notepad `"$EnvFile`"" }
Copy-Item $EnvFile (Join-Path $App '.env') -Force
Ok ('Variáveis salvas (só neste PC): ' + (Valor $EnvFile 'INSTANCIA_NOME') + ', prioridade ' + (Valor $EnvFile 'PRIORIDADE') + '.')

# Bot antigo: fecha a janela (ou o processo escondido) e tira do início do Windows, para não haver dois.
$janelas = @(Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" | Where-Object { $_.CommandLine -match 'bot-italoinfotec.*(iniciar|assumir-agora)\.bat' -or ($Antiga -and $_.CommandLine -and $_.CommandLine.Contains($Antiga)) })
$filhos = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ParentProcessId -in $janelas.ProcessId })
foreach ($p in $janelas + $filhos) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
if ($janelas.Count) { Ok 'Bot antigo fechado.' }
Remove-Item $Vbs -Force -ErrorAction SilentlyContinue
if ($Antiga) { foreach ($b in 'iniciar.bat','assumir-agora.bat','iniciar-com-windows.bat') {
  $c = Join-Path $Antiga $b
  if (Test-Path $c) { Move-Item $c "$c.antigo" -Force }
} }
$soltos = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'node(\.exe)?"?\s+src[\\/]index\.js' })
if ($soltos.Count) { Aviso 'Há outro programa Node aberto que pode ser o bot antigo. Se houver uma janela preta dele, feche; na dúvida, reinicie o PC no final.' }

# ---------------------------------------------------------------------------
Passo '4/5 Ligar sozinho com o Windows'
$runnerTxt = @"
# Gerado pelo instalador do Bot da Ítalo InfoTec. Mantém o bot rodando e reinicia se cair.
`$App  = '$App'
`$Log  = '$(Join-Path $Logs 'bot.log')'
`$Old  = '$(Join-Path $Logs 'bot.anterior.log')'
Set-Location `$App
while (`$true) {
  if ((Test-Path `$Log) -and ((Get-Item `$Log).Length -gt 10MB)) { Move-Item `$Log `$Old -Force }
  Copy-Item '$EnvFile' (Join-Path `$App '.env') -Force -ErrorAction SilentlyContinue
  Add-Content -Path `$Log -Encoding UTF8 -Value ("[" + (Get-Date -Format s) + "] iniciando bot")
  cmd /c "node ""`$App\src\index.js"" >> ""`$Log"" 2>&1"
  Add-Content -Path `$Log -Encoding UTF8 -Value ("[" + (Get-Date -Format s) + "] bot parou (codigo " + `$LASTEXITCODE + "); reiniciando em 10s")
  Start-Sleep -Seconds 10
}
"@
[IO.File]::WriteAllText($Runner, $runnerTxt, (New-Object System.Text.UTF8Encoding($true)))
$usuario = "$env:USERDOMAIN\$env:USERNAME"
$acao    = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Runner`""
$aoEntrar = New-ScheduledTaskTrigger -AtLogOn -User $usuario
$aoLigar  = New-ScheduledTaskTrigger -AtStartup
$config  = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
function Ligar-Tarefa([string]$logon, $gatilhos) {
  $quem = New-ScheduledTaskPrincipal -UserId $usuario -LogonType $logon -RunLevel Limited
  Register-ScheduledTask -TaskName $Task -Action $acao -Trigger $gatilhos -Settings $config -Principal $quem -Force | Out-Null
  Start-ScheduledTask -TaskName $Task
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 3
    try { $r = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 5; if ($r.ok) { return $r } } catch {}
  }
  return $null
}
# S4U: roda com a sua conta sem precisar entrar no Windows, e sem guardar a senha.
# Se este PC não aceitar (algumas contas de empresa), volta ao modo antigo: liga quando você entra.
$h = $null
try { $h = Ligar-Tarefa 'S4U' @($aoLigar, $aoEntrar) } catch { Aviso ('Este PC não aceitou ligar o bot sem login: ' + $_.Exception.Message) }
if ($h) { Ok 'O bot liga junto com o Windows, mesmo sem ninguém entrar.' }
else {
  Aviso 'Usando o modo antigo: o bot liga quando você entra no Windows.'
  Parar-Bot
  $h = Ligar-Tarefa 'Interactive' @($aoEntrar)
}
if (-not $h) { Falha ("O bot não respondeu. Veja o log: " + (Join-Path $Logs 'bot.log')) }
Ok "Bot rodando (tarefa '$Task') · papel: $($h.papel) · Firebase: $($h.firebase)"
if ($h.papel -eq 'reserva') { Ok 'Outro PC já está com o bot: este fica de reserva e assume se aquele parar.' }

# ---------------------------------------------------------------------------
Passo '5/5 Atalhos'
$manageTxt = @"
# Gerado pelo instalador do Bot da Ítalo InfoTec.
param([string]`$Acao = 'status', [switch]`$Elevado)
`$Clone = '$Clone'; `$App = '$App'; `$Task = '$Task'; `$Port = $Port; `$Log = '$(Join-Path $Logs 'bot.log')'
function Parar { Stop-ScheduledTask -TaskName `$Task -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { `$_.CommandLine -like '*infotec-bot*index.js*' } | ForEach-Object { Stop-Process -Id `$_.ProcessId -Force -ErrorAction SilentlyContinue }
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { `$_.CommandLine -like '*InfotecBot*executar.ps1*' } | ForEach-Object { Stop-Process -Id `$_.ProcessId -Force -ErrorAction SilentlyContinue } }
function Status { Write-Host ('Versão: ' + (git -C `$Clone log -1 --format='%h de %cd' --date=format:'%d/%m/%Y %H:%M'))
  Write-Host ('Tarefa: ' + (Get-ScheduledTask -TaskName `$Task).State)
  try { `$h = Invoke-RestMethod "http://127.0.0.1:`$Port/health" -TimeoutSec 8
    Write-Host ("Este PC: " + `$h.pc + " · papel: " + `$h.papel + " (reserva = esperando; assume se o outro PC parar)") -ForegroundColor Cyan
    Write-Host ("Bot respondendo · conectado ao Discord: " + `$(if (`$h.discord) { 'sim' } elseif (`$h.papel -eq 'reserva') { 'não (normal na reserva)' } else { 'NÃO, veja o log' }) + " · Firebase: " + `$h.firebase) -ForegroundColor Green }
  catch { Write-Host 'SEM RESPOSTA: o bot não está rodando. Use Reiniciar e veja o log.' -ForegroundColor Red } }
# O bot roda fora da sua sessão do Windows: se este atalho não conseguir pará-lo, pede permissão de administrador.
if (`$Acao -in 'reiniciar','parar','atualizar') {
  Parar; Start-Sleep 2
  `$aindaVivo = `$false
  try { `$aindaVivo = [bool](Invoke-RestMethod "http://127.0.0.1:`$Port/health" -TimeoutSec 4).ok } catch {}
  if (`$aindaVivo -and -not `$Elevado) {
    Write-Host 'Preciso da permissão de administrador para parar o bot. Confirme na janela do Windows.' -ForegroundColor Yellow
    Start-Process powershell.exe -Verb RunAs -ArgumentList "-NoProfile -NoExit -ExecutionPolicy Bypass -File ```"`$PSCommandPath```" `$Acao -Elevado"
    return
  }
  if (`$aindaVivo) { Write-Host 'Não consegui parar o bot. Reinicie o PC e tente de novo.' -ForegroundColor Red; return }
}
switch (`$Acao) {
  'log'       { Get-Content `$Log -Tail 80 -Wait -Encoding UTF8 }
  'reiniciar' { Start-ScheduledTask -TaskName `$Task; Start-Sleep 10; Status }
  'parar'     { Write-Host 'Bot parado. Ele volta quando o PC ligar ou você entrar no Windows de novo (ou use Reiniciar).' }
  'atualizar' { git -C `$Clone pull --ff-only; Push-Location `$App; npm.cmd install --omit=dev --no-audit --no-fund --loglevel=error; npm.cmd run -s check; Pop-Location; Start-ScheduledTask -TaskName `$Task; Start-Sleep 10; Status }
  'assumir'   { try { Invoke-RestMethod -Method Post "http://127.0.0.1:`$Port/assumir" -Headers @{ 'X-Infotec-Bot' = '1' } -TimeoutSec 8 | Out-Null
                Write-Host 'Pedido feito. Em até 2 minutos este PC fica com o bot. Para voltar ao normal, use Reiniciar neste PC.' -ForegroundColor Cyan } catch { Write-Host 'O bot não está rodando neste PC. Use Reiniciar.' -ForegroundColor Red } }
  'variaveis' { notepad '$EnvFile'; Write-Host 'Depois de salvar, use Reiniciar.' }
  default     { Status }
}
"@
[IO.File]::WriteAllText($Manage, $manageTxt, (New-Object System.Text.UTF8Encoding($true)))
$pasta = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Bot InfoTec'
New-Item -ItemType Directory -Force -Path $pasta | Out-Null
$atalhos = [ordered]@{ 'Status' = 'status'; 'Ver log' = 'log'; 'Reiniciar' = 'reiniciar'; 'Parar' = 'parar'; 'Atualizar' = 'atualizar'; 'Assumir neste PC' = 'assumir'; 'Editar variaveis' = 'variaveis' }
foreach ($nome in $atalhos.Keys) {
  $cmd = "@echo off`r`npowershell -NoProfile -ExecutionPolicy Bypass -File `"$Manage`" $($atalhos[$nome])`r`npause`r`n"
  [IO.File]::WriteAllText((Join-Path $pasta "$nome.cmd"), $cmd, (New-Object System.Text.ASCIIEncoding))
}
Ok "Pasta 'Bot InfoTec' criada na Área de Trabalho."
Write-Host ''
Write-Host '  PRONTO! No Discord, use /status para ver os dois PCs.' -ForegroundColor Green
if ($Antiga) { Write-Host "  Quando tudo estiver certo nos dois PCs, apague a pasta antiga: $Antiga (ela tem o token e a chave do Firebase)." -ForegroundColor Yellow }

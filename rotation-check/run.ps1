$ErrorActionPreference = 'Stop'
$cli = Get-Process opencode-cli | Select-Object -First 1 -ExpandProperty Path
$env:OPENCODE_CONFIG = (Resolve-Path "$PSScriptRoot/config.json").Path
$env:OPENCODE_DB = "$env:TEMP/opencode/rotation-isolated-v2.db"
$env:XDG_CONFIG_HOME = "$env:TEMP/opencode/rot-empty"
$env:XDG_DATA_HOME = "$env:TEMP/opencode/rot-empty-data"
$env:OPENAI_API_KEY = 'fake-local-only'
$failed = @()
foreach($scenario in $args){
  $env:ROTATION_SCENARIO = $scenario
  $ErrorActionPreference = 'Continue'
  $log = & $cli run --standalone --archived --title rotation-check -m openai/gpt-6.3-astra#max --print-logs 'Reply only CHECK_OK' 2>&1 | ForEach-Object {"$_"}
  $ErrorActionPreference = 'Stop'
  $n = switch ($scenario) { 'four' {4} 'all4' {4} 'add' {4} 'remove' {3} 'fifth' {5} 'remove5' {4} 'tool' {3} 'chain' {3} 'exhaust' {3} 'region' {1} 'policy' {1} default {2} }
  if($scenario -eq 'resume'){$n=8}
  if($scenario -eq 'interrupt'){$n=3}
  $profiles = if($scenario -eq 'tool'){2}elseif($scenario -eq 'resume'){6}else{$n}
  $success = $scenario -notin @('region','policy','exhaust','all4','interrupt')
  $ok = (($log -match 'CHECK_OK').Count -gt 0) -eq $success
  $ok = $ok -and (($log -match 'PROBE attempt').Count -eq $n) -and ($log -match "PROBE attempt $n profiles $profiles")
  $ok = $ok -and (($log -match 'PROBE request primary gpt-6.3-astra max').Count -eq $n)
  if($scenario -in @('tool','resume')){$ok = $ok -and (($log -match 'PROBE tool').Count -eq 1) -and ($log -match 'read completed')}
  if($scenario -eq 'resume'){$ok = $ok -and (($log -match 'PROBE paused 1').Count -eq 1)}
  if($scenario -eq 'interrupt'){$ok = $ok -and (($log -match 'PROBE interrupt').Count -eq 1)}
  Write-Output "$scenario passed=$ok"
  if(!$ok){
    $failed += $scenario
    $log | Select-String 'PROBE |level=ERROR|level=WARN|CHECK_OK|Error:' | ForEach-Object {"$_".Substring(0,[Math]::Min(200,"$_".Length))}
  }
}
if($failed.Count){exit 1}

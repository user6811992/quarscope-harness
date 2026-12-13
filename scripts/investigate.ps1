# scripts/investigate.ps1
# Run a reverse-engineering investigation as a sequence of bounded turns.
# State lives on disk (BRIEF / FINDINGS / NEXT), so hours of work survive
# a slow model, restarts and the per-turn wall-clock cap.
param(
  [Parameter(Mandatory = $true)][string]$Target,
  [string]$Name = '',
  [string]$Goal = 'Understand the program structure, protocol, and key behaviors.',
  [int]$Turns = 6,
  [int]$Port = 3000,
  [int]$LlamaPort = 8080,
  [string]$OutRoot = '',
  [switch]$DryRun,
  [switch]$PlanOnly
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http
$targetPath = (Resolve-Path $Target).Path
if (-not $Name) { $Name = [IO.Path]::GetFileNameWithoutExtension($targetPath) }
if (-not $OutRoot) { $OutRoot = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..\..')) 'investigations' }
$dir = Join-Path $OutRoot $Name
New-Item -ItemType Directory -Force -Path $dir | Out-Null

$briefPath = Join-Path $dir 'BRIEF.md'
$findingsPath = Join-Path $dir 'FINDINGS.md'
$nextPath = Join-Path $dir 'NEXT.md'

if (-not (Test-Path $briefPath)) {
  @"
# Investigation: $Name

- Target: $targetPath
- Goal: $Goal
- Started: $(Get-Date -Format o)
"@ | Set-Content $briefPath -Encoding UTF8
}
if (-not (Test-Path $findingsPath)) { '# Findings' | Set-Content $findingsPath -Encoding UTF8 }
if (-not (Test-Path $nextPath)) {
  'Open the binary, confirm format and providers, map sections, imports and exports.' | Set-Content $nextPath -Encoding UTF8
}

function Read-Tail([string]$p, [int]$max) {
  if (-not (Test-Path $p)) { return '' }
  $t = Get-Content $p -Raw
  if (-not $t) { return '' }
  if ($t.Length -le $max) { return $t }
  return '... (earlier findings omitted)' + "`n" + $t.Substring($t.Length - $max)
}

function Clean-Step([string]$s) {
  $s = $s.Trim()
  return ($s -replace '^\*+\s*', '' -replace '\*+$', '').Trim()
}

function Invoke-Turn([string]$promptText) {
  $body = @{
    message = $promptText
    model = 'qwen4'
    stream = $true
    sessionId = ('inv_' + $Name + '_' + (Get-Date -Format 'yyyyMMddHHmmssfff'))
  } | ConvertTo-Json
  # Invoke-WebRequest keeps a 5-minute ReadWriteTimeout that -TimeoutSec does not
  # change, so a silent model turn kills the stream. HttpClient has one deadline.
  $client = New-Object System.Net.Http.HttpClient
  $client.Timeout = [TimeSpan]::FromMinutes(60)
  try {
    $content = New-Object System.Net.Http.StringContent($body, [Text.Encoding]::UTF8, 'application/json')
    $resp = $client.PostAsync("http://127.0.0.1:$Port/api/chat", $content).GetAwaiter().GetResult()
    $rawText = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  } finally { $client.Dispose() }
  $events = foreach ($l in ($rawText -split "`n")) {
    if ($l -match '^data: ') { try { ($l -replace '^data: ', '').Trim() | ConvertFrom-Json } catch {} }
  }
  $done = $events | Where-Object { $_.type -eq 'done' } | Select-Object -Last 1
  return @{
    reply = [string]$done.reply
    toolCalls = @($events | Where-Object { $_.type -eq 'tool_call' }).Count
  }
}

function Get-NextStep([string]$reply, [string]$oldNext) {
  $m = [regex]::Matches($reply, '(?im)^\s*[*>#\-\s]*NEXT\s*[:：]\s*(.+?)\s*$')
  if ($m.Count -gt 0) { return (Clean-Step $m[$m.Count - 1].Groups[1].Value) }
  # The summary prompt may not ask for NEXT, so ask a small planner call.
  $tools = 'rea_open_binary, rea_binary_session, rea_inspect_pe_imports, rea_inspect_native_exports, rea_procedure_pseudo_code, rea_analyze_function, rea_batch_decompile, rea_search_procedures, rea_search_strings, rea_xrefs, rea_procedure_callers, rea_list_procedures, rea_execute_rizin_command, rea_inspect_analysis_view'
  $shapes = 'rea_open_binary {"path":"C:\\..."} | rea_procedure_pseudo_code {"procedure":"0x..."} | rea_analyze_function {"procedure":"0x...","detail":"summary"} | rea_search_procedures {"pattern":"004075"} | rea_search_strings {"pattern":"DCB","mode":"literal"} | rea_xrefs {"address":"0x..."} | rea_procedure_callers {"procedure":"0x..."} | rea_inspect_analysis_view {"source":{"kind":"retained-evidence","evidence_id":"ev_..."},"view":{"kind":"native","facet":"pseudocode","offset":0,"limit":8000}}'
  for ($attempt = 0; $attempt -lt 2; $attempt++) {
    try {
      $hint = if ($attempt -eq 0) {
        "Use only these tools: $tools. Exact argument shapes: $shapes. Reply with exactly one line: NEXT: call <tool> with <args> and state the expected result. No other text."
      } else {
        "The previous step was already attempted: $oldNext. Choose a different step that makes progress. Exact argument shapes: $shapes. Reply with exactly one line: NEXT: call <tool> with <args>."
      }
      $body = @{
        model = 'qwen4'
        messages = @(
          @{ role = 'system'; content = $hint },
          @{ role = 'user'; content = ('Current step: ' + $oldNext + "`n`nFindings:`n" + $reply.Substring(0, [Math]::Min(3000, $reply.Length))) }
        )
        max_tokens = 400
        stream = $false
      } | ConvertTo-Json -Depth 6
      $r = Invoke-RestMethod "http://127.0.0.1:$LlamaPort/v1/chat/completions" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 120
      $txt = [string]$r.choices[0].message.content
      $m2 = [regex]::Matches($txt, '(?im)NEXT\s*[:：]\s*(.+?)\s*$')
      $step = ''
      if ($m2.Count -gt 0) { $step = Clean-Step $m2[$m2.Count - 1].Groups[1].Value }
      elseif ($txt.Trim()) { $step = (($txt.Trim() -split "`n")[0]) }
      if ($step -and (($step -ne $oldNext) -or ($attempt -eq 1))) { return $step }
    } catch { Write-Warning "planner failed: $($_.Exception.Message)" }
  }
  return 'Continue from FINDINGS. Choose one unresolved question and answer it. Do not repeat completed work.'
}

if ($PlanOnly) {
  $sample = Read-Tail $findingsPath 3000
  Write-Host (Get-NextStep $sample (Get-Content $nextPath -Raw).Trim())
  exit 0
}

for ($i = 1; $i -le $Turns; $i++) {
  $brief = Read-Tail $briefPath 2000
  $findings = Read-Tail $findingsPath 8000
  $digestPath = Join-Path $dir 'raw\digest.md'
  $digest = if (Test-Path $digestPath) { Read-Tail $digestPath 4000 } else { '' }
  $next = (Get-Content $nextPath -Raw).Trim()
  if (-not $next) { $next = 'Pick the most valuable unresolved question and answer it.' }
  if ($next -match '^(?i)DONE') { Write-Host 'NEXT is DONE; nothing to do.'; break }

  $prompt = @"
You are continuing a reverse-engineering investigation.

$brief

FINDINGS SO FAR:
$findings

COLLECTED FACTS (deterministic, from raw/digest.md):
$digest

NEXT STEP (do only this):
$next

Call templates (use these exact shapes):
- rea_open_binary {"path":"C:\\..."}
- rea_binary_session {}
- rea_inspect_pe_imports {"path":"C:\\..."}
- rea_procedure_pseudo_code {"procedure":"0x..."}
- rea_analyze_function {"procedure":"0x...","detail":"summary"}
- rea_search_procedures {"pattern":"004075"}
- rea_search_strings {"pattern":"DCB","mode":"literal"}
- rea_batch_decompile {"addresses":["0x..."],"detail":"summary"}
- rea_inspect_analysis_view {"source":{"kind":"retained-evidence","evidence_id":"ev_..."},"view":{"kind":"native","facet":"pseudocode","offset":0,"limit":8000}}
- rea_procedure_callers {"procedure":"0x..."}
- rea_xrefs {"address":"0x..."}

Rules:
- Use the REA tools. Open the binary once this turn, then work from it.
- Never print tool calls as text (no <tool_call> XML, no JSON envelopes); call the tool through the interface.
- For callers or xrefs use rea_xrefs or rea_procedure_callers; there is no get_references_to tool.
- Work silently: call tools back-to-back without narrating between calls.
- When reading pseudocode or a list, request one large page (limit 8000), not many small pages.
- If an evidence id is missing, re-run the tool that produced it instead of stopping.
- If the previous step was attempted and failed, change the approach instead of repeating it.
- If the digest says decompilation is unavailable, use rea_execute_rizin_command with bounded commands (pd N @ 0x...). Do not call procedure_pseudo_code, procedure_callers, or xrefs on such a target.
- Keep each tool call bounded: small address ranges, narrow patterns.
- Do not repeat work already recorded in FINDINGS.
- Do not write files; return your results in the reply.
- Do not ask the user a question; choose the next step yourself.
- Keep the reply under 400 words and end with exactly one line beginning "NEXT:" naming the single next step, or "NEXT: DONE".
"@

  if ($DryRun) { Write-Host $prompt; break }

  Write-Host "[$i/$Turns] $(Get-Date -Format HH:mm:ss) next: $next"
  $turn = $null
  try { $turn = Invoke-Turn $prompt } catch { Write-Warning "turn $i failed: $($_.Exception.Message)" }
  if ($turn -and $turn.toolCalls -eq 0 -and ([string]$turn.reply).Length -lt 200) {
    # A short turn that called no tool cannot advance the investigation; retry once.
    Write-Warning "turn $i made no tool calls; retrying with a strict instruction"
    $strict = "You must call at least one tool this turn. Do not answer from memory and do not ask a question.`n`n" + $prompt
    try { $turn = Invoke-Turn $strict } catch { Write-Warning "retry failed: $($_.Exception.Message)" }
  }
  $reply = if ($turn) { [string]$turn.reply } else { '' }

  if (-not $reply.Trim()) { Write-Warning "turn $i returned no reply"; continue }
  if ($reply.Length -gt 8000) { $reply = $reply.Substring(0, 8000) + "`n... (truncated for the log)" }

  $stamp = Get-Date -Format o
  Add-Content -Path $findingsPath -Value "`n## Turn $i - $stamp`n`n$reply`n" -Encoding UTF8

  $nxt = Get-NextStep $reply $next
  Set-Content -Path $nextPath -Value $nxt -Encoding UTF8
  Write-Host "  -> NEXT: $nxt"
  if ($nxt -match '^(?i)DONE') { break }
}

Write-Host "Investigation folder: $dir"

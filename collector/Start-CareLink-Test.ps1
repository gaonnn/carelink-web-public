param([Parameter(Mandatory=$true)][string]$CsvPath, [switch]$Start)
$ErrorActionPreference = 'Stop'
$Uploader = Join-Path $PSScriptRoot 'ble_preview_uploader.py'
if (-not (Test-Path -LiteralPath $CsvPath -PathType Leaf)) { throw 'CSV not found. Pass -CsvPath to the BLE CSV file.' }
if (-not (Get-Command py -ErrorAction SilentlyContinue)) { throw 'Python launcher py is required.' }
Write-Host 'CareLink configured project. Original files are read only.'
& py $Uploader --self-test
if ($LASTEXITCODE -ne 0) { throw 'Self-test failed.' }
if (-not $Start) { & py $Uploader --csv $CsvPath } else { & py $Uploader --csv $CsvPath --start }
if ($LASTEXITCODE -ne 0) { throw 'Uploader exited with an error.' }

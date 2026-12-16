# Reference pass for the DOCX validation harness: Microsoft Word itself, driven headlessly,
# is the oracle. For every INPUT/DocxSample/*.docx it records Word's page count and exports a
# reference PDF; for every file the Lembaran engine saved (unmodified and edited) it records
# whether Word opens it and with how many pages. Results go to a JSON file the Node orchestrator
# merges into the side-by-side report.
#
# Called by scripts/validate-docx.mjs; run standalone with:
#   powershell -File scripts/word-reference.ps1 -InputDir INPUT/DocxSample -PdfDir .tmp/validation/pdf -OutJson .tmp/validation/word.json

param(
    [Parameter(Mandatory = $true)][string]$InputDir,
    [Parameter(Mandatory = $true)][string]$PdfDir,
    [string]$SavedDir = '',
    [string]$EditedDir = '',
    [Parameter(Mandatory = $true)][string]$OutJson
)

$ErrorActionPreference = 'Stop'
$null = New-Item -ItemType Directory -Force -Path $PdfDir
$null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $OutJson)

$results = @()
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0

function Get-WordPages([string]$path) {
    # ReadOnly open; a file Word cannot open at all throws and is recorded as an error
    $doc = $word.Documents.Open($path, $false, $true)
    try {
        $null = $doc.Repaginate()
        return [int]$doc.ComputeStatistics(2)
    }
    finally {
        $doc.Close($false)
    }
}

try {
    foreach ($file in (Get-ChildItem -Path $InputDir -Filter '*.docx' | Sort-Object Name)) {
        $entry = [ordered]@{ name = $file.Name }
        try {
            $entry.pages = Get-WordPages $file.FullName
            $pdf = Join-Path $PdfDir ([System.IO.Path]::GetFileNameWithoutExtension($file.Name) + '.pdf')
            $doc = $word.Documents.Open($file.FullName, $false, $true)
            try { $doc.ExportAsFixedFormat($pdf, 17) } finally { $doc.Close($false) }
            $entry.pdf = $pdf
        }
        catch { $entry.error = $_.Exception.Message }
        $results += [pscustomobject]$entry
        Write-Host ("reference {0}: {1}" -f $file.Name, $(if ($entry.pages) { "$($entry.pages) pages" } else { $entry.error }))
    }

    foreach ($pair in @(@{ kind = 'saved'; dir = $SavedDir }, @{ kind = 'edited'; dir = $EditedDir })) {
        if ([string]::IsNullOrEmpty($pair.dir) -or -not (Test-Path $pair.dir)) { continue }
        foreach ($file in (Get-ChildItem -Path $pair.dir -Filter '*.docx' | Sort-Object Name)) {
            $entry = [ordered]@{ name = $file.Name; kind = $pair.kind }
            try { $entry.pages = Get-WordPages $file.FullName }
            catch { $entry.error = $_.Exception.Message }
            $results += [pscustomobject]$entry
            Write-Host ("{0} {1}: {2}" -f $pair.kind, $file.Name, $(if ($entry.pages) { "$($entry.pages) pages" } else { $entry.error }))
        }
    }
}
finally {
    $word.Quit()
    $null = [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word)
}

$results | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 $OutJson
Write-Host "wrote $OutJson"

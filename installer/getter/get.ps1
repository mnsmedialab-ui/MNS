$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$base = 'https://raw.githubusercontent.com/mnsmedialab-ui/MNS/claude/lumora-studio-v2/installer-download/'
$name = 'Lumora-Studio-Setup-2.0.0.exe'
$dir = Join-Path $env:TEMP 'LumoraSetup'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$out = Join-Path $dir $name
foreach ($i in 0, 1) {
  Write-Output "Downloading part $($i + 1) of 2..."
  Invoke-WebRequest -UseBasicParsing -Uri ($base + $name + '.part' + $i) -OutFile (Join-Path $dir "part$i")
}
Write-Output 'Joining the parts...'
$fs = [IO.File]::Create($out)
foreach ($i in 0, 1) { $b = [IO.File]::ReadAllBytes((Join-Path $dir "part$i")); $fs.Write($b, 0, $b.Length) }
$fs.Close()
Remove-Item (Join-Path $dir 'part0'), (Join-Path $dir 'part1')
$h = (Get-FileHash $out -Algorithm SHA256).Hash.ToLower()
if ($h -ne '35bb38b67658b9a764fbe6afd656696cb63103cb24606f3a63f5125610e64255') { throw 'The download was damaged. Please run Get Lumora again.' }
Write-Output 'Download checked and complete.'

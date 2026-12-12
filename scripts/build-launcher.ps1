# Windows PowerShell 5.1, no SDK or NuGet packages required.
param([string] $OutputPath)
$ErrorActionPreference = 'Stop'
$root = (Get-Item -LiteralPath $PSScriptRoot).Parent.FullName
if (-not $OutputPath) { $OutputPath = Join-Path $root '开始游戏.exe' }
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { throw "需要 Windows x64 与 .NET Framework 4.8。" }
$icon = Join-Path $PSScriptRoot 'leanquest.ico'
$options = @(
  '/nologo', '/optimize+', '/codepage:65001', '/target:winexe', '/platform:x64',
  '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll',
  '/reference:System.IO.Compression.dll', "/out:$OutputPath"
)
if (Test-Path -LiteralPath $icon) { $options += "/win32icon:$icon" }
& $compiler @options (Join-Path $PSScriptRoot 'Launcher.cs')
if ($LASTEXITCODE -ne 0) { throw '编译启动器失败。' }
Get-Item -LiteralPath $OutputPath

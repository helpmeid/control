param(
  [Parameter(Mandatory=$true)][string]$InstallerPath,
  [Parameter(Mandatory=$true)][string]$InstallDirectory,
  [Parameter(Mandatory=$true)][string]$AppExecutable,
  [Parameter(Mandatory=$true)][int]$ParentProcessId,
  [Parameter(Mandatory=$true)][string]$ExpectedVersion,
  [Parameter(Mandatory=$true)][string]$ExpectedDigest,
  [Parameter(Mandatory=$true)][string]$ExpectedSigner,
  [Parameter(Mandatory=$true)][string]$ReadyFile
)

$ErrorActionPreference = 'Stop'
$backupDirectory = $null
$backupReady = $false
$updateComplete = $false

function Show-UpdateError([string]$Message) {
  Add-Type -AssemblyName System.Windows.Forms
  [System.Windows.Forms.MessageBox]::Show($Message, 'Control update failed', 'OK', 'Error') | Out-Null
}

function Restore-PreviousVersion {
  if (Test-Path -LiteralPath $InstallDirectory) {
    Remove-Item -LiteralPath $InstallDirectory -Recurse -Force
  }
  & robocopy $backupDirectory $InstallDirectory /E /COPY:DAT /DCOPY:DAT /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) {
    throw "Rollback copy failed with robocopy exit code $LASTEXITCODE. The backup remains at $backupDirectory."
  }
  Start-Process -FilePath $AppExecutable -WorkingDirectory $InstallDirectory -ErrorAction Stop | Out-Null
}

try {
  Set-Content -LiteralPath $ReadyFile -Value 'ready' -NoNewline
  Set-Location -LiteralPath $env:TEMP
  while (Get-Process -Id $ParentProcessId -ErrorAction SilentlyContinue) {
    Start-Sleep -Milliseconds 250
  }

  if (!(Test-Path -LiteralPath $InstallerPath -PathType Leaf) -or !(Test-Path -LiteralPath $InstallDirectory -PathType Container)) {
    throw 'The verified installer or current installation is missing.'
  }
  $actualDigest = (Get-FileHash -LiteralPath $InstallerPath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actualDigest -ne $ExpectedDigest.ToLowerInvariant()) {
    throw 'The installer checksum changed before installation.'
  }
  $installerSignature = Get-AuthenticodeSignature -LiteralPath $InstallerPath
  if ($installerSignature.Status -ne 'Valid' -or !$installerSignature.SignerCertificate) {
    throw 'Windows could not verify the installer signature immediately before installation.'
  }
  $hash = [System.Security.Cryptography.SHA256]::Create()
  try {
    $installerSigner = [BitConverter]::ToString($hash.ComputeHash($installerSignature.SignerCertificate.RawData)).Replace('-', '').ToLowerInvariant()
  } finally {
    $hash.Dispose()
  }
  if ($installerSigner -ne $ExpectedSigner.ToLowerInvariant()) {
    throw 'The installer signing certificate does not match the installed publisher.'
  }
  $resolvedInstall = (Resolve-Path -LiteralPath $InstallDirectory).ProviderPath.TrimEnd('\')
  if (!$AppExecutable.StartsWith($resolvedInstall + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'The application executable is outside the installation directory.'
  }

  $backupDirectory = Join-Path (Split-Path -LiteralPath $resolvedInstall -Parent) ('.Control-update-backup-' + [Guid]::NewGuid().ToString('N'))
  if (Test-Path -LiteralPath $backupDirectory) {
    throw 'The rollback backup path already exists.'
  }
  & robocopy $resolvedInstall $backupDirectory /E /COPY:DAT /DCOPY:DAT /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) {
    throw "Could not back up the current installation (robocopy exit code $LASTEXITCODE)."
  }
  $backupReady = $true

  $arguments = @('/S', ('"/D=' + $resolvedInstall + '"'))
  $installer = Start-Process -FilePath $InstallerPath -ArgumentList $arguments -Wait -PassThru -WindowStyle Hidden
  if ($installer.ExitCode -ne 0) {
    throw "The installer returned exit code $($installer.ExitCode)."
  }
  if (!(Test-Path -LiteralPath $AppExecutable -PathType Leaf)) {
    throw 'The installer did not leave the application executable in its existing location.'
  }
  $actualVersion = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($AppExecutable).ProductVersion
  if (!$actualVersion.StartsWith($ExpectedVersion, [System.StringComparison]::Ordinal)) {
    throw "The installed executable version '$actualVersion' does not match $ExpectedVersion."
  }
  $signature = Get-AuthenticodeSignature -LiteralPath $AppExecutable
  if ($signature.Status -ne 'Valid' -or !$signature.SignerCertificate) {
    throw 'Windows could not verify the updated application signature.'
  }
  $hash = [System.Security.Cryptography.SHA256]::Create()
  try {
    $actualSigner = [BitConverter]::ToString($hash.ComputeHash($signature.SignerCertificate.RawData)).Replace('-', '').ToLowerInvariant()
  } finally {
    $hash.Dispose()
  }
  if ($actualSigner -ne $ExpectedSigner.ToLowerInvariant()) {
    throw 'The updated application signing certificate does not match the installed publisher.'
  }
  Start-Process -FilePath $AppExecutable -WorkingDirectory $resolvedInstall -ErrorAction Stop | Out-Null
  $updateComplete = $true
  # Only remove the exact verified download, and only after the installed
  # application has been checked and launched. Leave failed/changed files alone.
  try {
    if (Test-Path -LiteralPath $InstallerPath -PathType Leaf) {
      $download = Get-Item -LiteralPath $InstallerPath
      if ($download.Name -eq ('Control-Setup-' + $ExpectedVersion + '.exe') -and
          !($download.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -and
          (Get-FileHash -LiteralPath $InstallerPath -Algorithm SHA256).Hash.ToLowerInvariant() -eq $ExpectedDigest.ToLowerInvariant()) {
        Remove-Item -LiteralPath $InstallerPath -ErrorAction Stop
      }
    }
  } catch {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show("Control updated successfully, but the downloaded installer could not be removed. You may delete it manually.", 'Control updated', 'OK', 'Warning') | Out-Null
  }
  try {
    Remove-Item -LiteralPath $backupDirectory -Recurse -Force
  } catch {
    Show-UpdateError "Control updated successfully, but its rollback backup could not be removed.`n`nBackup: $backupDirectory"
  }
} catch {
  $failure = $_.Exception.Message
  if ($updateComplete) {
    Show-UpdateError "Control updated successfully, but an update cleanup step failed.`n`n$failure"
  } elseif ($backupReady) {
    try {
      Restore-PreviousVersion
      Remove-Item -LiteralPath $backupDirectory -Recurse -Force
      Show-UpdateError "$failure`n`nThe previous version was restored."
    } catch {
      Show-UpdateError "$failure`n`nAutomatic rollback failed: $($_.Exception.Message)`nThe previous installation backup is at: $backupDirectory"
    }
  } else {
    if ($backupDirectory -and (Test-Path -LiteralPath $backupDirectory)) {
      try {
        Remove-Item -LiteralPath $backupDirectory -Recurse -Force
      } catch {
        $failure = "$failure`nPartial backup cleanup failed: $($_.Exception.Message)"
      }
    }
    Show-UpdateError "$failure`n`nThe existing installation was not changed."
  }
}

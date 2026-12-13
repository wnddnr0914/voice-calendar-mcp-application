#requires -Version 5.1
[CmdletBinding()]
param([switch]$DryRun, [string]$OAuthPath)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$work = $null
$code = 1
$lock = $null
$locked = $false
$oldPath = $env:VC_FIRST_OAUTH_PATH
try {
    if (-not $DryRun) {
        $lock = [Threading.Mutex]::new($false, 'Local\VoiceCalendarFirstProduction')
        try { $locked = $lock.WaitOne(0) }
        catch [Threading.AbandonedMutexException] { $locked = $true }
        if (-not $locked) { Write-Host '이미 최초 배포가 실행 중입니다.'; exit 1 }
        if (-not $OAuthPath) {
            try {
                Add-Type -AssemblyName System.Windows.Forms
                $picker = New-Object System.Windows.Forms.OpenFileDialog
                try {
                    $picker.Title = 'Google OAuth 웹 클라이언트 JSON을 선택하세요'
                    $picker.Filter = 'Google OAuth JSON (*.json)|*.json'
                    $picker.RestoreDirectory = $true
                    if ($picker.ShowDialog() -eq 'OK') { $OAuthPath = $picker.FileName }
                } finally { $picker.Dispose() }
            } catch { Write-Host '파일 경로를 직접 입력해 주세요.' }
        }
        if (-not $OAuthPath) { $OAuthPath = Read-Host 'OAuth JSON 경로 (Enter로 취소)' }
        if (-not $OAuthPath) { Write-Host '취소했습니다.'; exit 0 }
        $env:VC_FIRST_OAUTH_PATH = [IO.Path]::GetFullPath($OAuthPath.Trim().Trim('"'))
    }

    # Create the directory with a protected DACL, before writing any content.
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    $acl.SetOwner($sid)
    $rule = [Security.AccessControl.FileSystemAccessRule]::new(
        $sid, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow')
    $acl.AddAccessRule($rule)
    $base = [Environment]::GetFolderPath('LocalApplicationData')
    $name = 'vc-first-' + [guid]::NewGuid().ToString('N')
    $dir = [IO.DirectoryInfo]::new((Join-Path $base $name))
    if ($dir.Exists -or $dir.FullName.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'path' }
    if ($PSVersionTable.PSEdition -eq 'Desktop') { $dir.Create($acl) }
    else { [IO.FileSystemAclExtensions]::Create($dir, $acl) }
    $work = $dir.FullName
    $dir.Refresh()
    $actual = Get-Acl -LiteralPath $work
    $rules = $actual.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
    if (-not $actual.AreAccessRulesProtected -or $rules.Count -ne 1 -or
        $rules[0].IdentityReference.Value -ne $sid.Value -or
        $rules[0].AccessControlType -ne 'Allow' -or
        ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'acl' }

    $mode = if ($DryRun) { 'fixture' } else { 'interactive' }
    & node.exe (Join-Path $PSScriptRoot 'first-production.mjs') $mode $work
    $code = $LASTEXITCODE
} catch {
    Write-Host '실행 준비 실패. Node.js 설치, 경로 및 사용자 폴더 권한을 확인하세요.'
} finally {
    $env:VC_FIRST_OAUTH_PATH = $oldPath
    if ($work) {
        try {
            # A second cleanup in case the Node process was interrupted.
            [IO.File]::Delete((Join-Path $work 'secrets.json'))
            [IO.Directory]::Delete($work, $false)
        } catch {
            $code = 1
            Write-Host "임시 폴더 정리 실패. 직접 확인하세요. $work"
        }
    }
    if ($locked) { $lock.ReleaseMutex() }
    if ($lock) { $lock.Dispose() }
}
exit $code

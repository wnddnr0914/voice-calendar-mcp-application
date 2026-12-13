#requires -Version 5.1
[CmdletBinding()]
param([switch]$Live)
$ErrorActionPreference = 'Stop'
$proc = $null
$secure = $null
$ptr = [IntPtr]::Zero
$code = 1
try {
    if ($Live) {
        $secure = Read-Host '공공데이터포털 일반 인증키(Decoding)를 입력하세요' -AsSecureString
        if (!$secure -or !$secure.Length) { Write-Host '취소했습니다.'; exit 2 }
    } else {
        $secure = [Security.SecureString]::new()
        foreach ($c in 'fixture+/='.ToCharArray()) { $secure.AppendChar($c) }
    }
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    $info.WorkingDirectory = $PSScriptRoot
    $info.Arguments = '--experimental-strip-types check-holiday.mjs'
    if ($Live) { $info.Arguments += ' --live' }
    $info.UseShellExecute = $false
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    foreach ($key in 'NODE_DEBUG','NODE_DEBUG_NATIVE','NODE_OPTIONS','NODE_TLS_REJECT_UNAUTHORIZED','SSLKEYLOGFILE') {
        $info.EnvironmentVariables.Remove($key)
    }
    $proc = [Diagnostics.Process]::Start($info)
    # Child messages, including exceptions and request URLs, are never forwarded.
    $null = $proc.StandardOutput.BaseStream.CopyToAsync([IO.Stream]::Null)
    $null = $proc.StandardError.BaseStream.CopyToAsync([IO.Stream]::Null)
    try {
        $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
        for ($i = 0; $i -lt $secure.Length; $i++) {
            $proc.StandardInput.Write([char][Runtime.InteropServices.Marshal]::ReadInt16($ptr, 2 * $i))
        }
    } finally {
        if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    }
    $proc.StandardInput.Close()
    if (!$proc.WaitForExit(15000)) { $proc.Kill(); throw 'timeout' }
    $code = $proc.ExitCode
} catch {
    $code = 1
} finally {
    if ($secure) { $secure.Dispose() }
    if ($proc) { $proc.Dispose() }
}
switch ($code) {
    0 { if ($Live) { Write-Host '실제 HTTPS JSON 확인 성공. 2026년 12월 25일 공휴일을 확인했습니다.' }
        else { Write-Host '모의 검사 성공. 외부 요청 없음.' } }
    2 { Write-Host '입력 형식을 확인하세요. URL 인코딩 전 일반 인증키를 사용하세요.' }
    3 { Write-Host 'HTTPS 연결, 리디렉션 또는 응답 시간 초과를 확인하세요.' }
    4 { Write-Host 'HTTP 오류입니다. 활용 승인, 키 및 API 상태를 확인하세요.' }
    5 { Write-Host 'XML 응답입니다. 키와 승인 상태 및 JSON 지원 여부를 확인하세요.' }
    6 { Write-Host 'API 오류 또는 비정상 JSON 응답입니다. 키와 호출 한도를 확인하세요.' }
    7 { Write-Host '예상한 공휴일을 찾지 못했습니다. 운영에 반영하지 마세요.' }
    default { Write-Host '검사 실행 실패. Node.js 버전과 스크립트 경로를 확인하세요.' }
}
exit $code

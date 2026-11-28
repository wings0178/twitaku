param([string]$LibraryPath)
$ErrorActionPreference='Stop'
$taskRoot=$PSScriptRoot
$exe=Join-Path $taskRoot 'app\X保存庫.exe'
$id=(Get-Content -LiteralPath (Join-Path $taskRoot 'extension-id.txt') -Raw).Trim()
if($id -notmatch '^[a-p]{32}$'){throw 'Extension ID is invalid'}
if(-not(Test-Path -LiteralPath $exe)){throw 'Application is missing'}
if(-not $LibraryPath){$LibraryPath=Join-Path $taskRoot '保存データ'}
$settings=Join-Path $taskRoot 'settings.json'
if(-not(Test-Path -LiteralPath $settings)){
    $process=Start-Process -FilePath $exe -ArgumentList @('--init',('"'+$LibraryPath+'"')) -WindowStyle Hidden -Wait -PassThru
    if($process.ExitCode -ne 0 -or -not(Test-Path -LiteralPath $settings)){throw 'Initial library creation failed'}
}
$manifest=@{name='jp.local.x_library';description='ツイ拓 PC保存ツール';path=$exe;type='stdio';allowed_origins=@("chrome-extension://$id/")}
$manifestPath=Join-Path $taskRoot 'native-manifest.json'
[System.IO.File]::WriteAllText($manifestPath,($manifest|ConvertTo-Json -Depth 5),(New-Object System.Text.UTF8Encoding($false)))
foreach($browserName in @('Microsoft\Edge','Google\Chrome')){
    $key="HKCU:\Software\$browserName\NativeMessagingHosts\jp.local.x_library"
    New-Item -Path $key -Force|Out-Null
    Set-Item -LiteralPath $key -Value $manifestPath
}
$shell=New-Object -ComObject WScript.Shell
$shortcutPath=Join-Path $taskRoot 'ツイ拓.lnk'
if(-not(Test-Path -LiteralPath $shortcutPath)){
    $link=$shell.CreateShortcut($shortcutPath);$link.TargetPath=$exe;$link.WorkingDirectory=$taskRoot;$link.IconLocation="$exe,0";$link.Save()
}
Write-Output 'X_LIBRARY_INSTALLED'

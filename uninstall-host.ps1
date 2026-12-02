$ErrorActionPreference='Stop'
$expected=Join-Path $PSScriptRoot 'native-manifest.json'
foreach($browserName in @('Microsoft\Edge','Google\Chrome')){
    $key="HKCU:\Software\$browserName\NativeMessagingHosts\jp.local.twitaku_standalone"
    if(Test-Path -LiteralPath $key){
        $value=(Get-Item -LiteralPath $key).GetValue('')
        if($value -eq $expected){Remove-Item -LiteralPath $key}
    }
}
Write-Output '接続登録だけを解除しました。プログラム・保存データは残っています。'

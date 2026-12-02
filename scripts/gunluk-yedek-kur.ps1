<#
.SYNOPSIS
  Al Lulu Home — Günlük otomatik tam yedekleme (Windows Görev Zamanlayıcısı) kurulum/kaldırma betiği.
.DESCRIPTION
  Canlı Supabase veritabanından her gün belirlenen saatte salt-okunur tam yedek alır, SHA-256 doğrulamasını yapar,
  son N geçerli yedeği tutar (--saklama 14) ve istenirse ikinci bir konuma (harici disk / bulut klasörü) AES-256-GCM
  şifreli kopya üretir.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/gunluk-yedek-kur.ps1 -Hedef "D:\AlLulu-Yedek" -IkinciHedef "C:\Users\mmust\OneDrive\AlLulu-Sifreli-Yedek" -Prova
#>
param(
  [string]$Hedef = "$env:LOCALAPPDATA\AlLuluHome\tam-yedek",
  [string]$IkinciHedef = "",
  [string]$EnvDosyasi = "",
  [string]$Saat = "03:30",
  [int]$Saklama = 14,
  [switch]$Bildir,
  [switch]$Prova,
  [switch]$Kaldir
)

$ErrorActionPreference = "Stop"
$GorevAdi = "AlLuluHome-GunlukTamYedek"
$ProjeKoku = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$ScriptYol = Join-Path $ProjeKoku "scripts\tam-yedek.mjs"
$NodeYol = (Get-Command node).Source

if ($Kaldir) {
  if ($Prova) {
    Write-Host "[PROVA] '$GorevAdi' zamanlanmış görevi kaldırılacaktı."
    exit 0
  }
  Unregister-ScheduledTask -TaskName $GorevAdi -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "'$GorevAdi' zamanlanmış görevi kaldırıldı."
  exit 0
}

if (-not $EnvDosyasi) {
  $VarsayilanEnv = Join-Path $ProjeKoku ".env"
  if (Test-Path $VarsayilanEnv) { $EnvDosyasi = $VarsayilanEnv }
}
if (-not $EnvDosyasi -or -not (Test-Path $EnvDosyasi)) {
  throw ".env dosyası bulunamadı. -EnvDosyasi parametresiyle tam yolu verin."
}
if ($Saklama -lt 2) { throw "-Saklama en az 2 olmalıdır." }
if ($Saat -notmatch '^\d{2}:\d{2}$') { throw "-Saat HH:mm biçiminde olmalıdır (ör. 03:30)." }

$TamHedef = [System.IO.Path]::GetFullPath($Hedef)
if ($TamHedef.StartsWith($ProjeKoku, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Yedek hedefi proje klasörünün dışında olmalıdır: $TamHedef"
}

$Argumanlar = @(
  "`"$ScriptYol`"",
  "yedekle",
  "--hedef", "`"$TamHedef`"",
  "--env", "`"$EnvDosyasi`"",
  "--saklama", "$Saklama"
)
if ($IkinciHedef) {
  $TamIkinci = [System.IO.Path]::GetFullPath($IkinciHedef)
  $Argumanlar += @("--ikinci-hedef", "`"$TamIkinci`"")
}
if ($Bildir) {
  $Argumanlar += "--bildir"
}
$ArgMetni = $Argumanlar -join " "

if ($Prova) {
  Write-Host "=== GÜNLÜK YEDEK KURULUM PROVASI (KAYIT YAPILMADI) ==="
  Write-Host "Görev adı     : $GorevAdi"
  Write-Host "Çalışma saati : Her gün $Saat"
  Write-Host "Birincil hedef: $TamHedef (son $Saklama tam yedek korunur)"
  Write-Host "İkinci hedef  : $(if ($IkinciHedef) { [System.IO.Path]::GetFullPath($IkinciHedef) + ' (AES-256-GCM şifreli, YEDEK_SIFRE gerekli)' } else { '(belirtilmedi)' })"
  Write-Host "Komut         : `"$NodeYol`" $ArgMetni"
  exit 0
}

New-Item -ItemType Directory -Force -Path $TamHedef | Out-Null
$Acl = Get-Acl $TamHedef
$Acl.SetAccessRuleProtection($true, $false)
foreach ($Kimlik in @([System.Security.Principal.WindowsIdentity]::GetCurrent().Name, "BUILTIN\Administrators", "NT AUTHORITY\SYSTEM")) {
  $Kural = New-Object System.Security.AccessControl.FileSystemAccessRule($Kimlik, "FullControl", "ContainerInherit,ObjectInherit", "None", "Allow")
  $Acl.AddAccessRule($Kural)
}
Set-Acl -Path $TamHedef -AclObject $Acl

$Eylem = New-ScheduledTaskAction -Execute $NodeYol -Argument $ArgMetni -WorkingDirectory $ProjeKoku
$Tetik = New-ScheduledTaskTrigger -Daily -At $Saat
$Ayar = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun:$false -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $GorevAdi -Action $Eylem -Trigger $Tetik -Settings $Ayar -Description "Al Lulu Home günlük salt-okunur tam veritabanı ve görsel yedeği" -Force | Out-Null
Write-Host "Kuruldu: '$GorevAdi' her gün saat $Saat'te çalışacak -> $TamHedef"
